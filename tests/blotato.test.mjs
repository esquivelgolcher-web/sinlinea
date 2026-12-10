import { test } from "node:test";
import assert from "node:assert/strict";
import { crearClienteBlotato, recortarHashtags, HOST_BLOTATO } from "../src/lib/blotato.mjs";
import { ErrorIncierto, esIncierto } from "../src/lib/incierto.mjs";

// Nunca red real: un fetch falso que responde por "MÉTODO ruta" (una respuesta fija, una lista que se consume en orden
// o una función) y registra cada llamada con sus cabeceras y su cuerpo.
const CLAVE = "blt_clave-secreta+de/prueba==";
const respuesta = (status, json) => ({ ok: status >= 200 && status < 300, status, json: async () => json });
function blotatoFalso(rutas = {}) {
  const llamadas = [];
  const impl = async (url, opciones = {}) => {
    const u = new URL(url);
    const metodo = opciones.method || "GET";
    const clave = `${metodo} ${u.pathname}`;
    llamadas.push({ clave, url, query: Object.fromEntries(u.searchParams), headers: opciones.headers || {}, cuerpo: opciones.body ? JSON.parse(opciones.body) : null });
    let r = rutas[clave];
    if (Array.isArray(r)) r = r.length > 1 ? r.shift() : r[0];
    if (typeof r === "function") r = await r(opciones);
    if (r === undefined) return respuesta(404, { message: `sin respuesta simulada para ${clave}` });
    return r.http ? respuesta(r.http, r.json ?? {}) : respuesta(200, r);
  };
  return { impl, llamadas };
}
const silencio = { info: () => {}, warn: () => {} };
function cliente(f, extra = {}) {
  const esperas = [];
  const c = crearClienteBlotato({ clave: CLAVE, cuentaId: "76431", usuarioEsperado: "@sinlinea.pa", fetchImpl: f.impl, esperar: async (ms) => { esperas.push(ms); }, log: silencio, ...extra });
  c.esperas = esperas;
  return c;
}
const CUENTAS = { items: [{ id: "76431", platform: "instagram", username: "sinlinea.pa" }, { id: "111", platform: "instagram", username: "otra.cuenta" }] };
const sinClave = (texto) => !String(texto).includes(CLAVE) && !String(texto).includes("clave-secreta");

test("(blotato) la base, la cabecera blotato-api-key y la interfaz que usa PUBLICAR (envío en un paso, cuota que no bloquea)", async () => {
  assert.equal(HOST_BLOTATO, "https://backend.blotato.com/v2");
  const f = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS });
  const c = cliente(f);
  assert.equal(c.envioEnUnPaso, true);
  for (const m of ["perfil", "cuota", "imagenPublica", "enviarPublicacion", "esperarPublicacion", "estadoContenedor", "publicarImagen"]) assert.equal(typeof c[m], "function", m);
  assert.deepEqual(await c.cuota(), { usados: 0, limite: 100 }, "Blotato no expone la cuota de Instagram: no se bloquea");
  assert.equal(f.llamadas.length, 0, "la cuota no llama a la API");
  await c.perfil();
  assert.equal(f.llamadas[0].url, "https://backend.blotato.com/v2/users/me/accounts?platform=instagram");
  assert.equal(f.llamadas[0].headers["blotato-api-key"], CLAVE);
  assert.throws(() => crearClienteBlotato({ clave: "", cuentaId: "76431" }), /clave/i);
  assert.throws(() => crearClienteBlotato({ clave: CLAVE, cuentaId: "" }), /cuentaId|cuenta/i);
});

test("(blotato) identidad: la cuenta configurada existe y su usuario es el de la marca; usuario distinto, cuenta inexistente y 401 se informan sin la clave", async () => {
  const ok = await cliente(blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS })).perfil();
  assert.deepEqual(ok, { username: "sinlinea.pa", userId: "76431", coincideId: true, coincideUsuario: true });
  const otro = await cliente(blotatoFalso({ "GET /v2/users/me/accounts": { items: [{ id: "76431", platform: "instagram", username: "impostor" }] } })).perfil();
  assert.equal(otro.username, "impostor");
  assert.equal(otro.coincideUsuario, false, "PUBLICAR compara el usuario con marca.usuario y no publica");
  await assert.rejects(cliente(blotatoFalso({ "GET /v2/users/me/accounts": { items: [{ id: "111", platform: "instagram", username: "otra.cuenta" }] } })).perfil(),
    (err) => /76431/.test(err.message) && /no está conectada|no aparece/.test(err.message) && /@otra\.cuenta/.test(err.message));
  await assert.rejects(cliente(blotatoFalso({ "GET /v2/users/me/accounts": { http: 401, json: { message: `invalid api key ${CLAVE}` } } })).perfil(),
    (err) => err.status === 401 && /clave/i.test(err.message) && sinClave(err.message));
});

test("(blotato) publicar una imagen: POST /posts con accountId, texto, mediaUrls e instagram (sin mediaType ni scheduledTime); 201 → in-progress → published con su enlace", async () => {
  const f = blotatoFalso({
    "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-1" } },
    "GET /v2/posts/ps-1": [{ status: "in-progress" }, { status: "published", publicUrl: "https://www.instagram.com/p/abc/" }],
  });
  const c = cliente(f);
  const id = await c.enviarPublicacion({ imageUrls: ["https://u.github.io/sinlinea/img/x.jpg"], caption: "Texto\n\n#SinLínea" });
  assert.equal(id, "ps-1");
  const envio = f.llamadas.find((l) => l.clave === "POST /v2/posts");
  assert.deepEqual(envio.cuerpo, { post: { accountId: "76431", content: { text: "Texto\n\n#SinLínea", mediaUrls: ["https://u.github.io/sinlinea/img/x.jpg"], platform: "instagram" }, target: { targetType: "instagram" } } });
  assert.equal(envio.headers["blotato-api-key"], CLAVE);
  assert.equal(envio.headers["content-type"], "application/json");
  const r = await c.esperarPublicacion(id);
  assert.deepEqual(r, { idMedia: "ps-1", permalink: "https://www.instagram.com/p/abc/" });
  assert.ok(c.esperas.length >= 2 && c.esperas.every((ms) => ms >= 10000), "al menos 10 s entre consultas de estado");
  // La interfaz de una sola llamada también existe (envía y espera).
  const f2 = blotatoFalso({ "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-2" } }, "GET /v2/posts/ps-2": { status: "published", publicUrl: "https://www.instagram.com/p/def/" } });
  assert.deepEqual(await cliente(f2).publicarImagen({ imageUrl: "https://u/y.jpg", caption: "x" }), { idMedia: "ps-2", permalink: "https://www.instagram.com/p/def/" });
});

test("(blotato) carrusel: varias imágenes en un solo envío, en orden (máx. 10)", async () => {
  const f = blotatoFalso({ "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-c" } } });
  const urls = ["https://u/1.jpg", "https://u/2.jpg", "https://u/3.jpg"];
  assert.equal(await cliente(f).enviarPublicacion({ imageUrls: urls, caption: "c" }), "ps-c");
  assert.deepEqual(f.llamadas[0].cuerpo.post.content.mediaUrls, urls);
  assert.equal(f.llamadas[0].cuerpo.post.content.mediaType, undefined);
  await assert.rejects(cliente(blotatoFalso()).enviarPublicacion({ imageUrls: Array.from({ length: 11 }, (_, i) => `https://u/${i}.jpg`), caption: "c" }), /10/);
  await assert.rejects(cliente(blotatoFalso()).enviarPublicacion({ imageUrls: [], caption: "c" }), /imagen/i);
});

test("(blotato) failed → error con el errorMessage de Blotato; agotar las consultas → incierto con el postSubmissionId (nunca se reenvía)", async () => {
  const f = blotatoFalso({ "GET /v2/posts/ps-f": [{ status: "in-progress" }, { status: "failed", errorMessage: "Instagram rejected the image" }] });
  await assert.rejects(cliente(f).esperarPublicacion("ps-f"), (err) => !esIncierto(err) && /Instagram rejected the image/.test(err.message));
  const g = blotatoFalso({ "GET /v2/posts/ps-x": { status: "in-progress" } });
  const c = cliente(g, { consultas: 4 });
  await assert.rejects(c.esperarPublicacion("ps-x"), (err) => err instanceof ErrorIncierto && err.contenedorId === "ps-x" && /ps-x/.test(err.message));
  assert.equal(g.llamadas.length, 4, "bucle acotado");
  assert.equal(g.llamadas.every((l) => l.clave === "GET /v2/posts/ps-x"), true, "solo consultas de estado: ningún POST nuevo");
  // Un fallo de red o un 5xx al consultar el estado no es «error»: la publicación ya se envió; se sigue consultando.
  const h = blotatoFalso({ "GET /v2/posts/ps-r": [() => { throw new TypeError("fetch failed"); }, { http: 502, json: {} }, { status: "published", publicUrl: "https://www.instagram.com/p/r/" }] });
  assert.deepEqual(await cliente(h).esperarPublicacion("ps-r"), { idMedia: "ps-r", permalink: "https://www.instagram.com/p/r/" });
  const k = blotatoFalso({ "GET /v2/posts/ps-k": () => { throw new TypeError("fetch failed"); } });
  await assert.rejects(cliente(k, { consultas: 2 }).esperarPublicacion("ps-k"), (err) => esIncierto(err) && err.contenedorId === "ps-k");
});

test("(blotato) el envío: un corte de red o un 5xx tras enviarlo es incierto (sin id); un rechazo claro (4xx) es error; 201 sin postSubmissionId es incierto", async () => {
  const corte = blotatoFalso({ "POST /v2/posts": () => { throw new TypeError("fetch failed"); } });
  await assert.rejects(cliente(corte).enviarPublicacion({ imageUrls: ["https://u/1.jpg"], caption: "c" }), (err) => esIncierto(err));
  assert.equal(corte.llamadas.length, 1, "no se reintenta a ciegas");
  const caido = blotatoFalso({ "POST /v2/posts": { http: 503, json: { message: "upstream" } } });
  await assert.rejects(cliente(caido).enviarPublicacion({ imageUrls: ["https://u/1.jpg"], caption: "c" }), (err) => esIncierto(err));
  const rechazo = blotatoFalso({ "POST /v2/posts": { http: 422, json: { message: "accountId not found" } } });
  await assert.rejects(cliente(rechazo).enviarPublicacion({ imageUrls: ["https://u/1.jpg"], caption: "c" }), (err) => !esIncierto(err) && /accountId not found/.test(err.message) && err.status === 422);
  const sinId = blotatoFalso({ "POST /v2/posts": { http: 201, json: {} } });
  await assert.rejects(cliente(sinId).enviarPublicacion({ imageUrls: ["https://u/1.jpg"], caption: "c" }), (err) => esIncierto(err));
});

test("(blotato) error de medio: se reintenta UNA vez subiendo las imágenes por /media; si /media no puede bajarla (90009) es error", async () => {
  const f = blotatoFalso({
    "POST /v2/posts": [{ http: 422, json: { message: "Could not download media from mediaUrls" } }, { http: 201, json: { postSubmissionId: "ps-m" } }],
    "POST /v2/media": (op) => ({ http: 201, json: { url: `https://database.blotato.com/${JSON.parse(op.body).url.split("/").pop()}` } }),
  });
  assert.equal(await cliente(f).enviarPublicacion({ imageUrls: ["https://u/1.jpg", "https://u/2.jpg"], caption: "c" }), "ps-m");
  assert.deepEqual(f.llamadas.map((l) => l.clave), ["POST /v2/posts", "POST /v2/media", "POST /v2/media", "POST /v2/posts"]);
  assert.deepEqual(f.llamadas[1].cuerpo, { url: "https://u/1.jpg" });
  assert.deepEqual(f.llamadas[3].cuerpo.post.content.mediaUrls, ["https://database.blotato.com/1.jpg", "https://database.blotato.com/2.jpg"]);
  const g = blotatoFalso({
    "POST /v2/posts": { http: 422, json: { message: "Media could not be fetched from the URL" } },
    "POST /v2/media": { http: 400, json: { code: 90009, message: "unable to download" } },
  });
  await assert.rejects(cliente(g).enviarPublicacion({ imageUrls: ["https://u/1.jpg"], caption: "c" }), (err) => !esIncierto(err) && /90009|bajar|descargar/.test(err.message));
  assert.equal(g.llamadas.filter((l) => l.clave === "POST /v2/posts").length, 1, "sin medio alojado no se reenvía");
  const h = blotatoFalso({ "POST /v2/posts": [{ http: 422, json: { code: 90009, message: "x" } }, { http: 422, json: { message: "failed to download media again" } }], "POST /v2/media": { http: 201, json: { url: "https://database.blotato.com/x.jpg" } } });
  await assert.rejects(cliente(h).enviarPublicacion({ imageUrls: ["https://u/1.jpg"], caption: "c" }), /failed to download media again/);
  assert.equal(h.llamadas.filter((l) => l.clave === "POST /v2/posts").length, 2, "solo un reintento");
  // Solo un error de BAJAR el medio (90009 o «could not be fetched», «media» + fetch/download) lleva a /media; cualquier
  // otro rechazo que mencione la imagen o el medio es un error y no se reintenta.
  for (const message of ["Image aspect ratio is not supported", "invalid media url", "media type not allowed"]) {
    const n = blotatoFalso({ "POST /v2/posts": { http: 422, json: { message } }, "POST /v2/media": { http: 201, json: { url: "https://database.blotato.com/x.jpg" } } });
    await assert.rejects(cliente(n).enviarPublicacion({ imageUrls: ["https://u/1.jpg"], caption: "c" }), (err) => !esIncierto(err) && err.message.includes(message));
    assert.deepEqual(n.llamadas.map((l) => l.clave), ["POST /v2/posts"], message);
  }
});

test("(blotato) cada llamada lleva un tiempo máximo (AbortSignal); un timeout al crear es incierto (sin id) y al consultar el estado cuenta como «desconocido» en esa consulta", async () => {
  const f = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-t" } }, "GET /v2/posts/ps-t": { status: "published", publicUrl: "u" } });
  const senales = [];
  const espia = { impl: async (url, op = {}) => { senales.push(op.signal); return f.impl(url, op); } };
  const c = cliente(espia, { tiempoMaximoMs: 1234 });
  await c.perfil();
  await c.enviarPublicacion({ imageUrls: ["https://u/1.jpg"], caption: "c" });
  await c.esperarPublicacion("ps-t");
  await c.estadoContenedor("ps-t");
  await c.imagenPublica("https://u/1.jpg");
  assert.equal(senales.length, 5);
  assert.ok(senales.every((x) => x instanceof AbortSignal), "todas con señal de tiempo máximo");
  const tiempo = () => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); };
  const lento = blotatoFalso({ "POST /v2/posts": tiempo });
  await assert.rejects(cliente(lento).enviarPublicacion({ imageUrls: ["https://u/1.jpg"], caption: "c" }), (err) => esIncierto(err) && !err.contenedorId);
  assert.equal(lento.llamadas.length, 1, "no se reintenta a ciegas");
  const consulta = blotatoFalso({ "GET /v2/posts/ps-l": [tiempo, { status: "published", publicUrl: "https://www.instagram.com/p/l/" }] });
  assert.deepEqual(await cliente(consulta).esperarPublicacion("ps-l"), { idMedia: "ps-l", permalink: "https://www.instagram.com/p/l/" });
  // Con el tiempo real: una respuesta que nunca llega se corta.
  const colgado = { impl: (url, op) => new Promise((_, rechazar) => op.signal.addEventListener("abort", () => rechazar(op.signal.reason))) };
  await assert.rejects(cliente(colgado, { tiempoMaximoMs: 20 }).enviarPublicacion({ imageUrls: ["https://u/1.jpg"], caption: "c" }), (err) => esIncierto(err));
});

test("(blotato) notaCaption: dice si el caption se recortará a 5 hashtags (para anotarlo en el destino), sin tocar el texto aprobado", () => {
  const c = cliente(blotatoFalso());
  assert.equal(c.notaCaption("T #a #b"), null);
  assert.match(c.notaCaption("T #a #b #c #d #e #f #g"), /caption recortado a 5 hashtags.*#f #g/);
});

test("(blotato) más de 5 hashtags: se quitan los sobrantes del final, se dejan los 5 primeros y se avisa en el log", async () => {
  assert.deepEqual(recortarHashtags("Sin hashtags"), { texto: "Sin hashtags", quitados: [] });
  const r = recortarHashtags("Titular con #Uno en medio.\n\nFuente: La Prensa https://x.com/a#ancla\n\n#Dos #Tres #Cuatro #Cinco #Seis #Siete");
  assert.deepEqual(r.quitados, ["#Seis", "#Siete"]);
  assert.equal(r.texto, "Titular con #Uno en medio.\n\nFuente: La Prensa https://x.com/a#ancla\n\n#Dos #Tres #Cuatro #Cinco");
  const unicode = recortarHashtags("#SinLínea #Panamá #Política #Economía #Glosa\n#LaGarzaMaría");
  assert.deepEqual(unicode.quitados, ["#LaGarzaMaría"]);
  assert.equal(unicode.texto, "#SinLínea #Panamá #Política #Economía #Glosa");
  const avisos = [];
  const f = blotatoFalso({ "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-h" } } });
  await cliente(f, { log: { info: () => {}, warn: (m) => avisos.push(m) } }).enviarPublicacion({ imageUrls: ["https://u/1.jpg"], caption: "T\n\n#a #b #c #d #e #f" });
  assert.equal(f.llamadas[0].cuerpo.post.content.text, "T\n\n#a #b #c #d #e");
  assert.ok(avisos.some((m) => /5 hashtags/.test(m) && /#f/.test(m)), "aviso en el log");
});

test("(blotato) reconciliar: estadoContenedor traduce published/failed/in-progress a la evidencia de PUBLICAR", async () => {
  const f = blotatoFalso({
    "GET /v2/posts/ps-p": { status: "published", publicUrl: "https://www.instagram.com/p/p/" },
    "GET /v2/posts/ps-f": { status: "failed", errorMessage: "media rejected" },
    "GET /v2/posts/ps-i": { status: "in-progress" },
    "GET /v2/posts/ps-s": { status: "scheduled" },
    "GET /v2/posts/ps-x": { status: "" },
  });
  const c = cliente(f);
  assert.deepEqual(await c.estadoContenedor("ps-p"), { estado: "PUBLISHED", detalle: "", permalink: "https://www.instagram.com/p/p/" });
  assert.deepEqual(await c.estadoContenedor("ps-f"), { estado: "ERROR", detalle: "media rejected" });
  assert.equal((await c.estadoContenedor("ps-i")).estado, "EN_CURSO", "Blotato todavía lo tiene en marcha");
  assert.equal((await c.estadoContenedor("ps-s")).estado, "EN_CURSO");
  assert.equal((await c.estadoContenedor("ps-x")).estado, "DESCONOCIDO");
  assert.equal((await c.estadoContenedor("ps-404")).estado, "DESCONOCIDO", "no encontrado no es evidencia de nada");
  await assert.rejects(cliente(blotatoFalso({ "GET /v2/posts/ps-e": { http: 500, json: {} } })).estadoContenedor("ps-e"));
});

test("(blotato) la clave nunca aparece en mensajes de error (ni si la API o la red la devuelven)", async () => {
  const eco = blotatoFalso({ "POST /v2/posts": { http: 400, json: { message: `bad key ${CLAVE}` } }, "GET /v2/posts/ps-1": { status: "failed", errorMessage: `token ${CLAVE} rejected` } });
  await assert.rejects(cliente(eco).enviarPublicacion({ imageUrls: ["https://u/1.jpg"], caption: "c" }), (err) => sinClave(err.message));
  await assert.rejects(cliente(eco).esperarPublicacion("ps-1"), (err) => sinClave(err.message));
  const red = blotatoFalso({ "POST /v2/posts": () => { throw new TypeError(`connect failed with ${CLAVE}`); }, "GET /v2/users/me/accounts": () => { throw new TypeError(`boom ${CLAVE}`); } });
  await assert.rejects(cliente(red).enviarPublicacion({ imageUrls: ["https://u/1.jpg"], caption: "c" }), (err) => sinClave(err.message));
  await assert.rejects(cliente(red).perfil(), (err) => sinClave(err.message));
});

test("(blotato) imagenPublica comprueba la URL pública con HEAD, sin la clave", async () => {
  const llamadas = [];
  const c = crearClienteBlotato({ clave: CLAVE, cuentaId: "76431", fetchImpl: async (url, op = {}) => { llamadas.push({ url, op }); return { ok: true, status: url.endsWith("ok.jpg") ? 200 : 404, json: async () => ({}) }; }, esperar: async () => {}, log: silencio });
  assert.equal(await c.imagenPublica("https://u/ok.jpg"), true);
  assert.equal(await c.imagenPublica("https://u/no.jpg"), false);
  assert.equal(llamadas[0].op.method, "HEAD");
  assert.equal(JSON.stringify(llamadas).includes(CLAVE), false);
});
