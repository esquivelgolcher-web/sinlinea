// PUBLICAR con la agenda de Blotato (docs/superpowers/specs/2026-12-11-blotato-agenda-design.md): un post programado cuya
// hora aún no llegó se agenda en Blotato (scheduledTime = su hora); el publicador lo vigila (cancela y re-agenda si el
// operador lo cambia, cancela si lo retira) y, pasada la hora, confirma publicado / fallido / incierto. Nunca dos veces.
// Cliente real de src/lib/blotato.mjs con un fetch falso: nunca red real.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ejecutarPublicar as ejecutarPublicarReal, publicarCuentas } from "../src/publicar.mjs";
import { cargarConfig, cargarConfiguracion } from "../src/lib/config.mjs";
import { leerPosts, escribirPost } from "../src/lib/posts.mjs";
import { hashImagen, descartar } from "../src/lib/estados.mjs";
import { aprobarDestinos, actualizarVersion, quitarDeColaDestinos, decidirIncierto } from "../src/lib/destinos.mjs";
import { programarAutomatico } from "../src/lib/autoaprobar.mjs";
import { crearClienteBlotato } from "../src/lib/blotato.mjs";
import { raizConCuentas } from "./ayuda/cuentas.mjs";

const HUELLA = "huella-aprobada";
const huellaImagenDe = async () => ({ ok: true, sha: HUELLA });
const ejecutarPublicar = (args) => ejecutarPublicarReal({ huellaImagenDe, ...args });
const base = JSON.parse(fs.readFileSync("tests/fixtures/post-ejemplo.json", "utf8"));
const iso = "2026-12-11T13:00:00.000Z";
const ahora = new Date("2026-12-11T14:00:00Z"); // 09:00 en Panamá
const HORA = "2026-12-11T12:00:00-05:00"; // 17:00 UTC
const HORA_UTC = "2026-12-11T17:00:00.000Z";
const mas = (min, desde = Date.parse(HORA_UTC)) => new Date(desde + min * 60000);
const silencio = { info: () => {}, warn: () => {}, error: () => {} };
const real = cargarConfig("config.json");
const cfg = { ...real, pages: { baseUrl: "https://u.github.io/sinlinea" }, automatico: { generar: true, publicar: true } };
const CLAVE = "blt_clave-secreta-de-prueba==";
const TEXTO = "Sube el pasaje del Metro\n\nFuente: La Prensa\n\n#SinLínea #Panamá";

const conImagen = (p) => ({ ...p, imagen: { ruta: `public/img/${p.id}.jpg`, url: `https://u.github.io/sinlinea/img/${p.id}.jpg`, hash: hashImagen(p, 1), version: 1, renderizada: iso } });
const idDe = (sufijo) => base.id.slice(0, -4) + sufijo;
const pieza = (sufijo, hora = HORA) => aprobarDestinos(conImagen({ ...base, id: idDe(sufijo) }), hora, { versiones: { instagram: TEXTO }, imagenSha: HUELLA }, iso);

function raizCon(posts) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "puba-"));
  fs.mkdirSync(path.join(raiz, "data/sinlinea"), { recursive: true });
  for (const p of posts) escribirPost(path.join(raiz, "posts"), p);
  return raiz;
}
const leer = (raiz, id) => leerPosts(path.join(raiz, "posts")).find((p) => p.id === id);
const reescribir = (raiz, post) => escribirPost(path.join(raiz, "posts"), post);
function persistenciaSimulada(raiz) {
  const eventos = [];
  const remoto = new Map();
  return {
    eventos, remoto,
    sincronizar: async () => { eventos.push(["sincronizar"]); return { ok: true }; },
    guardar: async (rutas, mensaje) => {
      const copia = rutas.map((r) => JSON.parse(fs.readFileSync(path.join(raiz, r), "utf8")));
      eventos.push(["guardar", mensaje, copia[0]]);
      rutas.forEach((r, i) => remoto.set(r, copia[i]));
      return { ok: true };
    },
    descartarLocal: async () => { eventos.push(["descartar"]); },
  };
}

// Fetch falso de Blotato. `rutas`: "MÉTODO /ruta" (sin query) → respuesta, lista (se consume) o función.
function blotatoFalso(rutas = {}, { alAgendar = null } = {}) {
  const llamadas = [];
  const impl = async (url, op = {}) => {
    const u = new URL(url);
    const metodo = op.method || "GET";
    if (metodo === "HEAD") return { ok: true, status: 200, json: async () => ({}) };
    const clave = `${metodo} ${u.pathname}`;
    llamadas.push({ clave, query: u.searchParams, cuerpo: op.body ? JSON.parse(op.body) : null });
    if (clave === "POST /v2/posts" && alAgendar) alAgendar();
    let r = rutas[clave];
    if (Array.isArray(r)) r = r.length > 1 ? r.shift() : r[0];
    if (typeof r === "function") r = await r(op);
    if (r === undefined) return { ok: false, status: 404, json: async () => ({ message: "no encontrado" }) };
    const status = r.http || 200;
    return { ok: status < 300, status, json: async () => (r.http ? r.json ?? {} : r) };
  };
  return {
    impl, llamadas,
    posts: () => llamadas.filter((l) => l.clave === "POST /v2/posts"),
    borrados: () => llamadas.filter((l) => l.clave.startsWith("DELETE ")),
  };
}
const CUENTAS = { items: [{ id: "76431", platform: "instagram", username: "sinlinea.pa" }] };
const AGENDAS = (hora = HORA_UTC, id = 8307575) => ({ items: [{ id, scheduledAt: hora, account: { id: "76431" }, draft: {} }] });
const rutasAgendar = (ps = "ps-1", extra = {}) => ({
  "GET /v2/users/me/accounts": CUENTAS,
  // Como Blotato: el 201 devuelve el scheduledTime pedido.
  "POST /v2/posts": (op) => ({ http: 201, json: { postSubmissionId: ps, scheduledTime: JSON.parse(op.body).scheduledTime } }),
  "GET /v2/schedules": AGENDAS(),
  ...extra,
});
const blotato = (f) => crearClienteBlotato({ clave: CLAVE, cuentaId: "76431", usuarioEsperado: "@sinlinea.pa", fetchImpl: f.impl, esperar: async () => {}, log: silencio, consultas: 2 });
const correr = (raiz, f, { cuando = ahora, config = cfg, log = silencio, persistencia = persistenciaSimulada(raiz) } = {}) =>
  ejecutarPublicar({ config, raiz, ahora: cuando, ig: blotato(f), persistencia, log });
async function agendada(sufijo, { post = null } = {}) {
  const p = post || pieza(sufijo);
  const raiz = raizCon([p]);
  await correr(raiz, blotatoFalso(rutasAgendar()));
  assert.equal(leer(raiz, p.id).destinos.instagram.intento.fase, "agendado");
  return { p, raiz };
}

test("(agenda) un programado con la hora por llegar se agenda en Blotato: «agendando» en el remoto ANTES del POST, scheduledTime en la raíz, y queda agendado (sigue programado) con su postSubmissionId, hora, huella y agendaId", async () => {
  const p = pieza("0a01");
  const raiz = raizCon([p]);
  const pers = persistenciaSimulada(raiz);
  let remotoAlAgendar = null;
  const f = blotatoFalso(rutasAgendar(), { alAgendar: () => { remotoAlAgendar = structuredClone(pers.remoto.get(`posts/${p.id}.json`)); } });
  const infos = [];
  const r = await correr(raiz, f, { persistencia: pers, log: { info: (m) => infos.push(m), warn: () => {} } });
  assert.deepEqual(r.agendados, [p.id]);
  assert.deepEqual(r.publicados, []);
  assert.equal(remotoAlAgendar.destinos.instagram.intento.fase, "agendando", "la fase agendando está en el remoto antes del POST");
  assert.equal(remotoAlAgendar.destinos.instagram.intento.via, "blotato");
  const envio = f.posts();
  assert.equal(envio.length, 1);
  assert.equal(envio[0].cuerpo.scheduledTime, HORA_UTC, "en la raíz del cuerpo");
  assert.equal(envio[0].cuerpo.post.scheduledTime, undefined);
  assert.equal(envio[0].cuerpo.post.content.text, TEXTO);
  const g = leer(raiz, p.id);
  assert.equal(g.estado, "programado", "el panel lo sigue viendo programado");
  assert.equal(g.destinos.instagram.estado, "pendiente");
  const it = g.destinos.instagram.intento;
  assert.equal(it.fase, "agendado");
  assert.equal(it.via, "blotato");
  assert.equal(it.contenedorId, "ps-1");
  assert.equal(it.hora, HORA_UTC);
  assert.equal(it.agendaId, "8307575");
  assert.match(it.huella, /^[0-9a-f]{16}$/);
  assert.ok(it.inicio);
  assert.ok(infos.some((m) => m.includes(`Agendado ${p.id} en Blotato para`) && m.includes("12:00")), infos.join("\n"));
  assert.equal(f.llamadas.some((l) => l.clave.startsWith("GET /v2/posts/")), false, "no se espera la confirmación: sale a su hora");
});

test("(agenda) un agendado sin cambios no se vuelve a agendar ni se llama a la API mientras su hora no llega", async () => {
  const { p, raiz } = await agendada("0a02");
  for (const cuando of [ahora, mas(-30), mas(1)]) {
    const f = blotatoFalso(rutasAgendar("NO"));
    const r = await correr(raiz, f, { cuando });
    assert.deepEqual(f.llamadas, [], `a ${cuando.toISOString()}: ninguna llamada`);
    assert.equal(leer(raiz, p.id).destinos.instagram.intento.contenedorId, "ps-1");
    assert.deepEqual(r.publicados, []);
  }
});

test("(agenda) el operador edita el texto: se cancela la agenda (DELETE 204) y se agenda de nuevo con el texto nuevo en la misma corrida", async () => {
  const { p, raiz } = await agendada("0a03");
  reescribir(raiz, actualizarVersion(leer(raiz, p.id), "instagram", "Texto corregido\n\n#SinLínea", iso));
  const f = blotatoFalso(rutasAgendar("ps-2", { "DELETE /v2/schedules/8307575": { http: 204 } }));
  const r = await correr(raiz, f);
  assert.equal(f.borrados().length, 1);
  assert.equal(f.posts().length, 1);
  assert.equal(f.posts()[0].cuerpo.post.content.text, "Texto corregido\n\n#SinLínea");
  assert.ok(f.llamadas.findIndex((l) => l.clave.startsWith("DELETE")) < f.llamadas.findIndex((l) => l.clave === "POST /v2/posts"), "primero se cancela");
  assert.deepEqual(r.agendados, [p.id]);
  const it = leer(raiz, p.id).destinos.instagram.intento;
  assert.equal(it.contenedorId, "ps-2");
  assert.equal(it.fase, "agendado");
});

test("(agenda) el operador cambia la hora (aprobar de nuevo): se cancela y se agenda a la hora nueva; sin agendaId se busca la agenda antes de cancelar", async () => {
  const { p, raiz } = await agendada("0a04");
  const g = leer(raiz, p.id);
  g.destinos.instagram.intento.agendaId = null;
  reescribir(raiz, aprobarDestinos(g, "2026-12-11T14:30:00-05:00", { versiones: { instagram: TEXTO }, imagenSha: HUELLA }, iso));
  const f = blotatoFalso(rutasAgendar("ps-3", { "DELETE /v2/schedules/8307575": { http: 204 }, "GET /v2/schedules": [AGENDAS(), AGENDAS("2026-12-11T19:30:00.000Z", 8307600)] }));
  await correr(raiz, f);
  assert.equal(f.borrados()[0].clave, "DELETE /v2/schedules/8307575");
  assert.equal(f.posts()[0].cuerpo.scheduledTime, "2026-12-11T19:30:00.000Z");
  const it = leer(raiz, p.id).destinos.instagram.intento;
  assert.equal(it.hora, "2026-12-11T19:30:00.000Z");
  assert.equal(it.agendaId, "8307600");
});

test("(agenda) el operador lo quita de la cola y lo descarta: se cancela la agenda y no se vuelve a agendar", async () => {
  const { p, raiz } = await agendada("0a05");
  reescribir(raiz, descartar(quitarDeColaDestinos(leer(raiz, p.id), iso), iso));
  const f = blotatoFalso(rutasAgendar("NO", { "DELETE /v2/schedules/8307575": { http: 204 } }));
  const infos = [];
  await correr(raiz, f, { log: { info: (m) => infos.push(m), warn: (m) => infos.push(m) } });
  assert.equal(f.borrados().length, 1);
  assert.equal(f.posts().length, 0);
  const g = leer(raiz, p.id);
  assert.equal(g.estado, "descartado");
  assert.deepEqual(g.agendasRetiradas ?? [], [], "resuelta: la agenda se canceló");
  assert.ok(infos.some((m) => /cancel/i.test(m) && m.includes(p.id)), infos.join("\n"));
  // Ya no hay nada que vigilar: la corrida siguiente no llama a la API.
  const f2 = blotatoFalso(rutasAgendar("NO"));
  await correr(raiz, f2);
  assert.deepEqual(f2.llamadas, []);
});

test("(agenda) volver a aprobar una pieza con una agenda retirada sin cancelar: no se agenda otra hasta cancelar la anterior", async () => {
  const { p, raiz } = await agendada("0a15");
  const retirada = quitarDeColaDestinos(leer(raiz, p.id), iso);
  reescribir(raiz, aprobarDestinos(retirada, "2026-12-11T14:30:00-05:00", { versiones: { instagram: TEXTO }, imagenSha: HUELLA }, iso));
  // La cancelación falla (Blotato caído): no se agenda la nueva.
  const caido = blotatoFalso(rutasAgendar("NO", { "DELETE /v2/schedules/8307575": { http: 500, json: { message: "boom" } } }));
  await correr(raiz, caido);
  assert.equal(caido.posts().length, 0, "nunca dos agendas de la misma pieza");
  assert.equal(leer(raiz, p.id).agendasRetiradas.length, 1);
  // Con la cancelación hecha, la nueva se agenda en la misma corrida.
  const ok = blotatoFalso(rutasAgendar("ps-n", { "DELETE /v2/schedules/8307575": { http: 204 }, "GET /v2/schedules": AGENDAS("2026-12-11T19:30:00.000Z", 9) }));
  await correr(raiz, ok);
  assert.equal(ok.posts().length, 1);
  const g = leer(raiz, p.id);
  assert.deepEqual(g.agendasRetiradas ?? [], []);
  assert.equal(g.destinos.instagram.intento.contenedorId, "ps-n");
});

test("(agenda) cancelar da 404 (Blotato ya no la tiene): no se re-agenda; pasada la hora se comprueba si salió", async () => {
  const { p, raiz } = await agendada("0a06");
  reescribir(raiz, actualizarVersion(leer(raiz, p.id), "instagram", "Texto corregido\n\n#SinLínea", iso));
  const f = blotatoFalso(rutasAgendar("NO", { "DELETE /v2/schedules/8307575": { http: 404, json: { message: "not found" } } }));
  const avisos = [];
  await correr(raiz, f, { log: { info: () => {}, warn: (m) => avisos.push(m) } });
  assert.equal(f.posts().length, 0, "sin cancelación confirmada no se agenda otra");
  const it = leer(raiz, p.id).destinos.instagram.intento;
  assert.equal(it.fase, "agendado");
  assert.equal(it.contenedorId, "ps-1");
  assert.ok(avisos.some((m) => m.includes(p.id)), avisos.join("\n"));
  // La corrida siguiente, antes de la hora, no insiste en cancelar.
  const f2 = blotatoFalso(rutasAgendar("NO", { "DELETE /v2/schedules/8307575": { http: 404, json: {} } }));
  await correr(raiz, f2);
  assert.equal(f2.borrados().length, 0);
  assert.equal(f2.posts().length, 0);
  // Pasada la hora: salió (con el texto anterior) → publicado.
  const f3 = blotatoFalso({ "GET /v2/posts/ps-1": { status: "published", publicUrl: "https://www.instagram.com/p/viejo/" }, "POST /v2/posts": { http: 201, json: { postSubmissionId: "NO" } } });
  const r3 = await correr(raiz, f3, { cuando: mas(6) });
  assert.equal(f3.posts().length, 0);
  assert.deepEqual(r3.publicados, [p.id]);
  assert.equal(leer(raiz, p.id).destinos.instagram.publicacion.permalink, "https://www.instagram.com/p/viejo/");
});

test("(agenda) pasada la hora (+5 min): published → publicado con su enlace; failed → error con su mensaje; antes de +5 min no se consulta", async () => {
  for (const [estado, esperado] of [[{ status: "published", publicUrl: "https://www.instagram.com/p/ok/" }, "publicado"], [{ status: "failed", errorMessage: "aspect ratio" }, "error"]]) {
    const { p, raiz } = await agendada("0a07");
    const antes = blotatoFalso({ "GET /v2/posts/ps-1": estado });
    await correr(raiz, antes, { cuando: mas(4) });
    assert.deepEqual(antes.llamadas, [], "dentro del margen no se consulta");
    const f = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "GET /v2/posts/ps-1": estado, "POST /v2/posts": { http: 201, json: { postSubmissionId: "NO" } } });
    const r = await correr(raiz, f, { cuando: mas(6) });
    assert.equal(f.posts().length, 0, "nunca se reenvía");
    const d = leer(raiz, p.id).destinos.instagram;
    assert.equal(d.estado, esperado);
    if (esperado === "publicado") { assert.deepEqual(r.publicados, [p.id]); assert.equal(d.publicacion.permalink, "https://www.instagram.com/p/ok/"); assert.equal(d.publicacion.id, "ps-1"); assert.equal(leer(raiz, p.id).estado, "publicado"); }
    else { assert.deepEqual(r.errores, [p.id]); assert.match(d.error.mensaje, /aspect ratio/); }
  }
});

test("(agenda) in-progress (el id de agenda no se resuelve) → se busca en GET /posts: publicado; nada → espera hasta +2 h y entonces incierto para el operador (sin reenviar)", async () => {
  const { p, raiz } = await agendada("0a08");
  const listado = { items: [{ id: "x", postTime: "2026-12-11T17:00:20Z", platform: "instagram", text: TEXTO, account: { id: "76431" }, state: { type: "published", postUrl: "https://www.instagram.com/p/lista/" } }] };
  const f = blotatoFalso({ "GET /v2/posts/ps-1": { status: "in-progress" }, "GET /v2/posts": listado });
  const r = await correr(raiz, f, { cuando: mas(10) });
  assert.deepEqual(r.publicados, [p.id]);
  assert.equal(leer(raiz, p.id).destinos.instagram.publicacion.permalink, "https://www.instagram.com/p/lista/");

  const otra = await agendada("0a18");
  const nada = () => blotatoFalso({ "GET /v2/posts/ps-1": { status: "in-progress" }, "GET /v2/posts": { items: [] }, "POST /v2/posts": { http: 201, json: { postSubmissionId: "NO" } } });
  const f1 = nada();
  await correr(otra.raiz, f1, { cuando: mas(60) });
  assert.equal(leer(otra.raiz, otra.p.id).destinos.instagram.estado, "pendiente", "antes de 2 h se espera");
  assert.equal(f1.posts().length, 0);
  const f2 = nada();
  const r2 = await correr(otra.raiz, f2, { cuando: mas(121) });
  assert.equal(f2.posts().length, 0);
  assert.deepEqual(r2.inciertos, [otra.p.id]);
  const d = leer(otra.raiz, otra.p.id).destinos.instagram;
  assert.equal(d.estado, "incierto");
  assert.match(d.intento.incierto.motivo, /Blotato.*ps-1/);
  assert.equal(d.intento.contenedorId, "ps-1", "la evidencia se conserva");
  // Incierto: la corrida siguiente sigue sin reenviar (la reconciliación de siempre).
  const f3 = nada();
  await correr(otra.raiz, f3, { cuando: mas(200) });
  assert.equal(f3.posts().length, 0);
  assert.equal(leer(otra.raiz, otra.p.id).destinos.instagram.estado, "incierto");
});

test("(agenda) corte de red tras el POST de agenda → incierto sin id: nunca se repite el POST (ni antes ni después de la hora); si aparece en la agenda de Blotato vuelve a agendado", async () => {
  const p = pieza("0a09");
  const raiz = raizCon([p]);
  const f = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "POST /v2/posts": () => { throw new TypeError("fetch failed"); } });
  const r = await correr(raiz, f);
  assert.equal(f.posts().length, 1);
  assert.deepEqual(r.inciertos, [p.id]);
  let d = leer(raiz, p.id).destinos.instagram;
  assert.equal(d.estado, "incierto");
  assert.equal(d.intento.fase, "agendando");
  assert.equal(d.intento.contenedorId, null);
  for (const cuando of [ahora, mas(10), mas(300)]) {
    const f2 = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "GET /v2/schedules": { items: [] }, "POST /v2/posts": { http: 201, json: { postSubmissionId: "NO" } } });
    await correr(raiz, f2, { cuando });
    assert.equal(f2.posts().length, 0, `a ${cuando.toISOString()}: sin re-POST`);
    assert.equal(leer(raiz, p.id).destinos.instagram.estado, "incierto");
  }
  // Otra pieza igual, pero Blotato sí lo agendó: aparece en /schedules y vuelve a agendado (sin re-POST).
  const q = pieza("0a19");
  const raiz2 = raizCon([q]);
  await correr(raiz2, blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "POST /v2/posts": () => { throw new TypeError("fetch failed"); } }));
  const f3 = blotatoFalso({ "GET /v2/schedules": AGENDAS(), "POST /v2/posts": { http: 201, json: { postSubmissionId: "NO" } } });
  await correr(raiz2, f3);
  assert.equal(f3.posts().length, 0);
  d = leer(raiz2, q.id).destinos.instagram;
  assert.equal(d.estado, "pendiente");
  assert.equal(d.intento.fase, "agendado");
  assert.equal(d.intento.agendaId, "8307575");
  assert.equal(d.intento.incierto, undefined);
});

test("(agenda) Blotato rechaza el agendado (4xx) → error de destino con su mensaje; Reintentar lo vuelve a agendar", async () => {
  const p = pieza("0a10");
  const raiz = raizCon([p]);
  const f = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "POST /v2/posts": { http: 422, json: { message: "scheduledTime is invalid" } } });
  const r = await correr(raiz, f);
  assert.deepEqual(r.errores, [p.id]);
  assert.match(leer(raiz, p.id).destinos.instagram.error.mensaje, /scheduledTime is invalid/);
});

test("(agenda) el freno vencidoAutomatico no toca un automático agendado: pasada la hora se confirma con Blotato", async () => {
  const auto = programarAutomatico({ ...conImagen({ ...base, id: idDe("0a11") }), estado: "borrador", programado: null }, { config: { ...cfg, franjas: ["12:00"] }, ocupadas: [], ahora });
  assert.equal(auto.programado, HORA);
  assert.equal(auto.destinos, undefined, "el automático no lleva destinos");
  const { p, raiz } = await agendada("0a11", { post: auto });
  const g = leer(raiz, p.id);
  assert.equal(g.destinos.instagram.intento.fase, "agendado", "se persisten los destinos derivados con el agendado");
  assert.equal(g.aprobacion.modo, "automatico");
  const f = blotatoFalso({ "GET /v2/posts/ps-1": { status: "published", publicUrl: "https://www.instagram.com/p/auto/" } });
  const r = await correr(raiz, f, { cuando: mas(4 * 60) });
  assert.equal(r.descartados, undefined, "no se descarta");
  assert.deepEqual(r.publicados, [p.id]);
});

test("(agenda) solo se agenda dentro del horizonte (≤ 7 días) y con más de 2 min por delante; lo que ya llegó sigue la ruta de siempre (publicar ya)", async () => {
  const lejos = pieza("0a12", "2026-12-19T12:00:00-05:00");
  const justo = pieza("0a13", "2026-12-11T09:01:00-05:00");
  const raiz = raizCon([lejos, justo]);
  const f = blotatoFalso(rutasAgendar("NO"));
  const r = await correr(raiz, f);
  assert.equal(f.posts().length, 0);
  assert.deepEqual(r.agendados ?? [], []);
  assert.equal(leer(raiz, lejos.id).destinos.instagram.intento ?? null, null);
  // Ya llegó la hora y nunca se agendó: envío inmediato, sin scheduledTime.
  const f2 = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-ya" } }, "GET /v2/posts/ps-ya": { status: "published", publicUrl: "https://www.instagram.com/p/ya/" } });
  const r2 = await correr(raiz, f2, { cuando: new Date("2026-12-11T14:02:00Z") });
  assert.deepEqual(r2.publicados, [justo.id]);
  assert.equal(f2.posts()[0].cuerpo.scheduledTime, undefined);
});

test("(agenda) pausa general o Instagram apagado: los agendados se cancelan y vuelven a pendiente (con aviso); al encender se agendan de nuevo", async () => {
  for (const config of [{ ...cfg, automatico: { ...cfg.automatico, pausa: true } }, { ...cfg, automatico: { generar: true, publicar: false } }]) {
    const { p, raiz } = await agendada("0a14");
    const f = blotatoFalso({ "DELETE /v2/schedules/8307575": { http: 204 }, "POST /v2/posts": { http: 201, json: { postSubmissionId: "NO" } } });
    const avisos = [];
    await correr(raiz, f, { config, log: { info: (m) => avisos.push(m), warn: (m) => avisos.push(m) } });
    assert.equal(f.borrados().length, 1);
    assert.equal(f.posts().length, 0);
    const d = leer(raiz, p.id).destinos.instagram;
    assert.equal(d.estado, "pendiente");
    assert.equal(d.intento ?? null, null);
    assert.ok(avisos.some((m) => m.includes(p.id) && /cancel/i.test(m)), avisos.join("\n"));
    const f2 = blotatoFalso(rutasAgendar("ps-de-nuevo"));
    await correr(raiz, f2);
    assert.equal(leer(raiz, p.id).destinos.instagram.intento.contenedorId, "ps-de-nuevo");
  }
});

test("(agenda) publicarCuentas: con la cuenta en pausa crea igualmente el cliente de Blotato si hay agendados que cancelar (y no si no los hay)", async () => {
  const raiz = raizConCuentas({ cuentas: ["sinlinea"], prefijo: "pub-agenda-" });
  const ruta = path.join(raiz, "cuentas/sinlinea/config.json");
  const c = JSON.parse(fs.readFileSync(ruta, "utf8"));
  fs.writeFileSync(ruta, JSON.stringify({ ...c, automatico: { generar: true, publicar: true, pausa: true }, instagram: { ...c.instagram, via: "blotato" }, blotato: { cuentaId: "76431", claveSecreto: "BLOTATO_API_KEY" } }, null, 2));
  const configuracion = cargarConfiguracion(raiz);
  const creados = [];
  const igDe = () => { creados.push(1); return blotato(blotatoFalso({ "DELETE /v2/schedules/8307575": { http: 204 } })); };
  await publicarCuentas({ configuracion, raiz, ahora, log: silencio, igDe, soloCuenta: "sinlinea", porCuenta: true, env: { BLOTATO_API_KEY: CLAVE } });
  assert.equal(creados.length, 0, "sin agendados no hace falta el cliente");
  const p = pieza("0a16");
  const g = { ...p, cuenta: "sinlinea", destinos: { instagram: { ...p.destinos.instagram, intento: { n: 1, fase: "agendado", inicio: iso, actualizado: iso, contenedorId: "ps-1", via: "blotato", hora: HORA_UTC, huella: "x", agendaId: "8307575" } } } };
  escribirPost(path.join(raiz, "posts"), g);
  await publicarCuentas({ configuracion, raiz, ahora, log: silencio, igDe, soloCuenta: "sinlinea", porCuenta: true, env: { BLOTATO_API_KEY: CLAVE } });
  assert.equal(creados.length, 1);
  assert.equal(leer(raiz, p.id).destinos.instagram.intento ?? null, null, "cancelado y de vuelta a pendiente");
});

test("(agenda) un incierto agendado que el operador vuelve a pendiente antes de su hora: se cancela la agenda vieja (si existe) antes de agendar la nueva", async () => {
  const p = pieza("0a17");
  const raiz = raizCon([p]);
  await correr(raiz, blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "POST /v2/posts": () => { throw new TypeError("fetch failed"); } }));
  // Blotato no la lista todavía: sigue incierto; el operador decide «volver a pendiente».
  await correr(raiz, blotatoFalso({ "GET /v2/schedules": { items: [] } }));
  reescribir(raiz, decidirIncierto(leer(raiz, p.id), "instagram", "pendiente", {}, iso));
  assert.equal(leer(raiz, p.id).agendasRetiradas.length, 1);
  const f = blotatoFalso(rutasAgendar("ps-nuevo", { "DELETE /v2/schedules/8307575": { http: 204 } }));
  await correr(raiz, f);
  assert.equal(f.borrados().length, 1, "la vieja apareció en la agenda: se cancela");
  assert.equal(f.posts().length, 1);
  assert.equal(leer(raiz, p.id).destinos.instagram.intento.contenedorId, "ps-nuevo");
});
test("(agenda) el operador cambia el titular (la imagen queda por re-dibujar): se cancela y no se agenda hasta que la imagen nueva esté lista", async () => {
  const { p, raiz } = await agendada("0a20");
  reescribir(raiz, { ...leer(raiz, p.id), titular: "Titular corregido por el operador" });
  const f = blotatoFalso(rutasAgendar("NO", { "DELETE /v2/schedules/8307575": { http: 204 } }));
  await correr(raiz, f);
  assert.equal(f.borrados().length, 1, "Blotato publicaría la imagen vieja");
  assert.equal(f.posts().length, 0, "la imagen nueva aún no está");
  assert.equal(leer(raiz, p.id).destinos.instagram.intento ?? null, null);
  // Re-dibujada (regenerar), se agenda con la imagen nueva.
  const g = leer(raiz, p.id);
  reescribir(raiz, { ...g, imagen: { ...g.imagen, hash: hashImagen(g, 2), version: 2 } });
  const f2 = blotatoFalso(rutasAgendar("ps-img"));
  await correr(raiz, f2);
  assert.equal(f2.posts().length, 1);
  assert.equal(leer(raiz, p.id).destinos.instagram.intento.contenedorId, "ps-img");
});

test("(agenda) si no se puede subir la fase «agendando», no se agenda nada, la corrida se detiene y la pieza queda como estaba; la siguiente la agenda", async () => {
  const p = pieza("0a21");
  const raiz = raizCon([p]);
  const pers = persistenciaSimulada(raiz);
  const guardar = pers.guardar;
  pers.guardar = async (rutas, mensaje) => (/Instagram agendando$/.test(mensaje) ? { ok: false, motivo: "push rechazado" } : guardar(rutas, mensaje));
  const f = blotatoFalso(rutasAgendar("NO"));
  const r = await correr(raiz, f, { persistencia: pers });
  assert.equal(f.posts().length, 0);
  assert.equal(r.motivo, "persistencia");
  const d = leer(raiz, p.id).destinos.instagram;
  assert.equal(d.estado, "pendiente");
  assert.equal(d.intento ?? null, null, "sin un «agendando» local que parezca una corrida interrumpida");
  const f2 = blotatoFalso(rutasAgendar("ps-21"));
  await correr(raiz, f2);
  assert.equal(f2.posts().length, 1);
  assert.equal(leer(raiz, p.id).destinos.instagram.intento.contenedorId, "ps-21");
});

// C1 (revisión, escenario del revisor): quitar de la cola un agendado cuando Blotato ya lo publicó, confirmarlo y volver a
// aprobarlo producía un segundo POST. Ahora: no se puede retirar a ≤ 2 min de su hora; y si una agenda retirada a tiempo
// sale igual (no se pudo cancelar), la verdad manda: Instagram publicado con su enlace. Cero segundos POST.
const reaprobar = (post, hora, cuando) => aprobarDestinos(post, hora, { versiones: { instagram: TEXTO }, imagenSha: HUELLA }, cuando.toISOString());

test("(agenda) C1 (revisor): quitar de la cola a ≤ 2 min de su hora o después lanza «pudo salir ya»; Blotato lo publica, se confirma y no hay segundo POST", async () => {
  const { p, raiz } = await agendada("0f01");
  for (const cuando of [mas(-2), mas(1), mas(10)]) {
    assert.throws(() => quitarDeColaDestinos(leer(raiz, p.id), cuando.toISOString()), /pudo salir ya; espera a que se confirme/);
  }
  const f1 = blotatoFalso({ ...rutasAgendar("NO"), "GET /v2/posts/ps-1": { status: "published", publicUrl: "https://instagram.com/p/X" } });
  await correr(raiz, f1, { cuando: mas(10) });
  const tras = leer(raiz, p.id);
  assert.equal(tras.estado, "publicado");
  assert.equal(tras.destinos.instagram.publicacion.permalink, "https://instagram.com/p/X");
  // El operador intenta volver a aprobarlo para las 14:30: la pieza ya está publicada.
  assert.throws(() => reaprobar(leer(raiz, p.id), "2026-12-11T14:30:00-05:00", mas(20)), /ya está publicada/);
  const f2 = blotatoFalso(rutasAgendar("ps-2"));
  await correr(raiz, f2, { cuando: mas(25) });
  assert.equal(f1.posts().length + f2.posts().length, 0, "cero segundos POST");
});

test("(agenda) C1: una agenda retirada a tiempo que Blotato publicó igual (no se pudo cancelar) manda sobre la re-aprobación: Instagram publicado con su enlace y cero segundos POST", async () => {
  const { p, raiz } = await agendada("0f02");
  reescribir(raiz, quitarDeColaDestinos(leer(raiz, p.id), mas(-30).toISOString()));
  const caido = { "DELETE /v2/schedules/8307575": { http: 500, json: { message: "boom" } } };
  await correr(raiz, blotatoFalso(rutasAgendar("NO", caido)), { cuando: mas(-29) });
  reescribir(raiz, reaprobar(leer(raiz, p.id), "2026-12-11T14:30:00-05:00", mas(-20)));
  const f1 = blotatoFalso(rutasAgendar("ps-2", caido));
  await correr(raiz, f1, { cuando: mas(-15) });
  assert.equal(f1.posts().length, 0, "con la retirada sin cancelar no se agenda otra");
  // Pasada la hora: Blotato la publicó.
  const f2 = blotatoFalso(rutasAgendar("ps-2", { "GET /v2/posts/ps-1": { status: "published", publicUrl: "https://instagram.com/p/X" } }));
  const avisos = [];
  const r2 = await correr(raiz, f2, { cuando: mas(10), log: { info: () => {}, warn: (m) => avisos.push(m) } });
  assert.equal(f2.posts().length, 0);
  const g = leer(raiz, p.id);
  assert.equal(g.estado, "publicado", "solo iba a Instagram: la pieza queda publicada");
  assert.equal(g.destinos.instagram.estado, "publicado");
  assert.equal(g.destinos.instagram.publicacion.permalink, "https://instagram.com/p/X");
  assert.equal(g.agendasRetiradas[0].resultado.estado, "publicado");
  assert.equal(g.agendasRetiradas[0].resultado.aplicado, true);
  assert.ok(r2.publicados.includes(p.id));
  assert.ok(avisos.some((m) => m.includes(p.id) && /publicó la versión agendada que se había retirado/.test(m)), avisos.join("\n"));
  const f3 = blotatoFalso(rutasAgendar("ps-3"));
  await correr(raiz, f3, { cuando: mas(25) });
  await correr(raiz, f3, { cuando: mas(150) });
  assert.equal(f3.posts().length, 0, "cero segundos POST");
});

test("(agenda) C1: la pieza que quedó en borrador también pasa a publicada si su agenda retirada salió; una retirada sin evidencia 2 h después deja Instagram incierto y bloquea hasta que el operador decide", async () => {
  const { p, raiz } = await agendada("0f03");
  reescribir(raiz, quitarDeColaDestinos(leer(raiz, p.id), mas(-30).toISOString()));
  await correr(raiz, blotatoFalso({ "GET /v2/schedules": { items: [] } }), { cuando: mas(-3) }); // agendaId guardado: DELETE da 404 → sinAgenda
  const f = blotatoFalso({ "GET /v2/posts/ps-1": { status: "published", publicUrl: "https://instagram.com/p/B" } });
  await correr(raiz, f, { cuando: mas(6) });
  const g = leer(raiz, p.id);
  assert.equal(g.estado, "publicado");
  assert.equal(g.destinos.instagram.publicacion.permalink, "https://instagram.com/p/B");

  // Sin evidencia: incierto; bloquea el agendado de la re-aprobación hasta que el operador decide.
  const { p: q, raiz: raiz2 } = await agendada("0f04");
  reescribir(raiz2, quitarDeColaDestinos(leer(raiz2, q.id), mas(-30).toISOString()));
  reescribir(raiz2, reaprobar(leer(raiz2, q.id), "2026-12-11T16:00:00-05:00", mas(-20))); // 21:00 UTC = mas(240)
  const nada = { "DELETE /v2/schedules/8307575": { http: 404, json: {} }, "GET /v2/posts/ps-1": { status: "in-progress" }, "GET /v2/posts": { items: [] } };
  const f1 = blotatoFalso(rutasAgendar("ps-2", nada));
  await correr(raiz2, f1, { cuando: mas(-10) });
  await correr(raiz2, f1, { cuando: mas(60) });
  assert.equal(f1.posts().length, 0);
  assert.equal(leer(raiz2, q.id).destinos.instagram.estado, "pendiente", "aún en el plazo de confirmación");
  await correr(raiz2, f1, { cuando: mas(121) });
  const inc = leer(raiz2, q.id);
  assert.equal(inc.destinos.instagram.estado, "incierto");
  assert.equal(inc.destinos.instagram.intento.contenedorId, "ps-1");
  assert.equal(inc.agendasRetiradas[0].resultado.estado, "incierto");
  await correr(raiz2, f1, { cuando: mas(130) });
  assert.equal(f1.posts().length, 0, "incierto: no se agenda ni se envía");
  // El operador comprueba Instagram y decide «no salió»: se agenda la versión nueva.
  reescribir(raiz2, decidirIncierto(leer(raiz2, q.id), "instagram", "pendiente", {}, mas(135).toISOString()));
  const f2 = blotatoFalso(rutasAgendar("ps-2", { ...nada, "GET /v2/schedules": AGENDAS("2026-12-11T21:00:00.000Z", 9) }));
  await correr(raiz2, f2, { cuando: mas(136) });
  assert.equal(f2.posts().length, 1);
  assert.equal(leer(raiz2, q.id).destinos.instagram.intento.contenedorId, "ps-2");
});

// I1 (revisión): la agenda se enlaza con su pieza por instante Y comienzo del texto; si no se distingue, no se borra nada.
// Y nunca se agendan dos piezas de la cuenta en el mismo instante.
const agendaCon = (id, text, hora = HORA_UTC) => ({ id, scheduledAt: hora, account: { id: "76431" }, draft: { accountId: "76431", content: { text, mediaUrls: [], platform: "instagram" } } });

test("(agenda) I1: dos piezas a la misma hora: se agenda una; la otra queda sin intento (aviso) y se agenda cuando el instante queda libre", async () => {
  const p1 = pieza("0e01");
  const p2 = pieza("0e02");
  const raiz = raizCon([p1, p2]);
  const f = blotatoFalso(rutasAgendar("ps-1"));
  const infos = [];
  await correr(raiz, f, { log: { info: (m) => infos.push(m), warn: (m) => infos.push(m) } });
  assert.equal(f.posts().length, 1);
  const [primero, segundo] = leer(raiz, p1.id).destinos.instagram.intento ? [p1, p2] : [p2, p1];
  assert.equal(leer(raiz, segundo.id).destinos.instagram.intento, null);
  assert.ok(infos.some((m) => m.includes(segundo.id) && /mismo instante/.test(m)), infos.join("\n"));
  // La corrida siguiente tampoco (el instante sigue ocupado), sin POST.
  const f2 = blotatoFalso(rutasAgendar("NO"));
  await correr(raiz, f2);
  assert.equal(f2.posts().length, 0);
  // Una agenda retirada sin resolver también ocupa el instante.
  reescribir(raiz, quitarDeColaDestinos(leer(raiz, primero.id), iso));
  const f3 = blotatoFalso(rutasAgendar("NO", { "DELETE /v2/schedules/8307575": { http: 500, json: { message: "boom" } } }));
  await correr(raiz, f3);
  assert.equal(f3.posts().length, 0);
  // Cancelada la retirada, el instante queda libre: se agenda la otra en la misma corrida.
  const f4 = blotatoFalso(rutasAgendar("ps-2", { "DELETE /v2/schedules/8307575": { http: 204 } }));
  await correr(raiz, f4);
  assert.equal(f4.posts().length, 1);
  assert.equal(leer(raiz, segundo.id).destinos.instagram.intento.contenedorId, "ps-2");
});

test("(agenda) I1: si la agenda a cancelar no se distingue (varias de la cuenta en ese instante con el mismo texto), no se borra nada y Instagram queda incierto con el motivo", async () => {
  const p = pieza("0e03");
  const raiz = raizCon([p]);
  // Al agendar, Blotato lista dos agendas iguales en ese instante: no se guarda agendaId.
  const dobles = { items: [agendaCon(11, TEXTO), agendaCon(12, TEXTO)] };
  await correr(raiz, blotatoFalso(rutasAgendar("ps-1", { "GET /v2/schedules": dobles })));
  assert.equal(leer(raiz, p.id).destinos.instagram.intento.agendaId, null);
  // El operador cambia el texto: hay que cancelar, pero no se sabe cuál.
  reescribir(raiz, actualizarVersion(leer(raiz, p.id), "instagram", "Texto corregido\n\n#SinLínea", iso));
  const f = blotatoFalso(rutasAgendar("NO", { "GET /v2/schedules": dobles, "DELETE /v2/schedules/11": { http: 204 }, "DELETE /v2/schedules/12": { http: 204 } }));
  await correr(raiz, f);
  assert.equal(f.borrados().length, 0, "no se borra ninguna");
  assert.equal(f.posts().length, 0);
  const d = leer(raiz, p.id).destinos.instagram;
  assert.equal(d.estado, "incierto");
  assert.match(d.intento.incierto.motivo, /varias agendas/);
  // Una retirada sin agendaId en la misma situación: tampoco se borra; Instagram queda incierto.
  const q = pieza("0e04");
  const raiz2 = raizCon([q]);
  await correr(raiz2, blotatoFalso(rutasAgendar("ps-9", { "GET /v2/schedules": dobles })));
  reescribir(raiz2, quitarDeColaDestinos(leer(raiz2, q.id), iso));
  const f2 = blotatoFalso(rutasAgendar("NO", { "GET /v2/schedules": dobles, "DELETE /v2/schedules/11": { http: 204 }, "DELETE /v2/schedules/12": { http: 204 } }));
  await correr(raiz2, f2);
  assert.equal(f2.borrados().length, 0);
  const g = leer(raiz2, q.id);
  assert.equal(g.destinos.instagram.estado, "incierto");
  assert.match(g.destinos.instagram.intento.incierto.motivo, /varias agendas/);
  assert.equal(f2.posts().length, 0);
});

// M1 (revisión): un agendado incierto sin id de seguimiento (corte de red tras el POST) también se busca en GET /posts
// pasada su hora + 5 min.
test("(agenda) M1: incierto sin id: pasada la hora + 5 min se busca en la lista de Blotato: publicado → publicado con su enlace; failed → error; nada → sigue incierto; antes no se busca", async () => {
  const preparar = async (sufijo) => {
    const p = pieza(sufijo);
    const raiz = raizCon([p]);
    await correr(raiz, blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "POST /v2/posts": () => { throw new TypeError("fetch failed"); } }));
    assert.equal(leer(raiz, p.id).destinos.instagram.intento.contenedorId, null);
    return { p, raiz };
  };
  const lista = (state) => ({ items: [{ id: "z", postTime: HORA_UTC, platform: "instagram", text: TEXTO, account: { id: "76431" }, state }] });
  const { p, raiz } = await preparar("0c01");
  const antes = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "GET /v2/schedules": { items: [] }, "GET /v2/posts": lista({ type: "published", postUrl: "https://www.instagram.com/p/M1/" }) });
  await correr(raiz, antes, { cuando: mas(4) });
  assert.equal(antes.llamadas.some((l) => l.clave === "GET /v2/posts"), false, "antes de hora + 5 min no se busca");
  assert.equal(leer(raiz, p.id).destinos.instagram.estado, "incierto");
  const f = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "GET /v2/posts": lista({ type: "published", postUrl: "https://www.instagram.com/p/M1/" }), "POST /v2/posts": { http: 201, json: { postSubmissionId: "NO" } } });
  await correr(raiz, f, { cuando: mas(6) });
  assert.equal(f.posts().length, 0);
  const g = leer(raiz, p.id);
  assert.equal(g.destinos.instagram.estado, "publicado");
  assert.equal(g.destinos.instagram.publicacion.permalink, "https://www.instagram.com/p/M1/");

  const { p: q, raiz: raiz2 } = await preparar("0c02");
  await correr(raiz2, blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "GET /v2/posts": lista({ type: "failed", errorMessage: "media rechazada" }) }), { cuando: mas(6) });
  const e = leer(raiz2, q.id).destinos.instagram;
  assert.equal(e.estado, "error");
  assert.match(e.error.mensaje, /media rechazada/);

  const { p: s, raiz: raiz3 } = await preparar("0c03");
  const nada = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "GET /v2/posts": { items: [] }, "POST /v2/posts": { http: 201, json: { postSubmissionId: "NO" } } });
  await correr(raiz3, nada, { cuando: mas(6) });
  assert.equal(nada.posts().length, 0);
  assert.ok(nada.llamadas.some((l) => l.clave === "GET /v2/posts"));
  assert.equal(leer(raiz3, s.id).destinos.instagram.estado, "incierto");
});

// M5 y M6 (revisión): la hora real es la que devuelve Blotato (aviso si difiere más de 60 s, sin re-agendar en bucle); un
// 429 al agendar no deja intento ni error: se reintenta en la próxima corrida.
test("(agenda) M5: el intento guarda la hora que devuelve Blotato; si difiere de la pedida más de 60 s, aviso; la corrida siguiente no lo cancela por «cambió la hora»", async () => {
  const p = pieza("0d01");
  const raiz = raizCon([p]);
  const otra = "2026-12-11T17:03:00.000Z";
  const avisos = [];
  await correr(raiz, blotatoFalso(rutasAgendar("ps-1", { "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-1", scheduledTime: otra } }, "GET /v2/schedules": AGENDAS(otra) })), { log: { info: () => {}, warn: (m) => avisos.push(m) } });
  const it = leer(raiz, p.id).destinos.instagram.intento;
  assert.equal(it.hora, otra);
  assert.equal(it.horaPedida, HORA_UTC);
  assert.equal(it.agendaId, "8307575", "la agenda se busca a la hora real");
  assert.ok(avisos.some((m) => m.includes(p.id) && /hora/.test(m) && /difiere|distinta/.test(m)), avisos.join("\n"));
  const f2 = blotatoFalso(rutasAgendar("NO", { "DELETE /v2/schedules/8307575": { http: 204 } }));
  await correr(raiz, f2);
  assert.equal(f2.borrados().length, 0);
  assert.equal(f2.posts().length, 0);
  // Igual a la pedida (o a menos de 60 s): sin aviso ni horaPedida.
  const q = pieza("0d02");
  const raiz2 = raizCon([q]);
  const avisos2 = [];
  await correr(raiz2, blotatoFalso(rutasAgendar("ps-2")), { log: { info: () => {}, warn: (m) => avisos2.push(m) } });
  assert.equal(leer(raiz2, q.id).destinos.instagram.intento.horaPedida, undefined);
  assert.deepEqual(avisos2, []);
});

test("(agenda) M6: un 429 al agendar no deja intento ni error (ni en el remoto); la corrida siguiente lo agenda", async () => {
  const p = pieza("0d03");
  const raiz = raizCon([p]);
  const pers = persistenciaSimulada(raiz);
  const f = blotatoFalso(rutasAgendar("NO", { "POST /v2/posts": { http: 429, json: { message: "Too many requests" } } }));
  const r = await correr(raiz, f, { persistencia: pers });
  assert.equal(f.posts().length, 1);
  assert.deepEqual(r.errores, []);
  assert.deepEqual(r.inciertos, []);
  const d = leer(raiz, p.id).destinos.instagram;
  assert.equal(d.estado, "pendiente");
  assert.equal(d.intento, null);
  assert.equal(d.error, null);
  assert.equal(pers.remoto.get(`posts/${p.id}.json`).destinos.instagram.intento, null, "el remoto tampoco queda «agendando»");
  const f2 = blotatoFalso(rutasAgendar("ps-1"));
  await correr(raiz, f2);
  assert.equal(f2.posts().length, 1);
  assert.equal(leer(raiz, p.id).destinos.instagram.intento.fase, "agendado");
});

// M2 (revisión): una cuenta archivada con agendados en Blotato se sigue vigilando (se cancelan los que no llegaron a su
// hora, se confirman los pasados); una cuenta con agendados vivos cuya vía ya no es Blotato avisa en cada corrida.
function cuentaCon(cambios) {
  const raiz = raizConCuentas({ cuentas: ["sinlinea"], prefijo: "pub-agenda-m2-" });
  const ruta = path.join(raiz, "cuentas/sinlinea/config.json");
  const c = JSON.parse(fs.readFileSync(ruta, "utf8"));
  fs.writeFileSync(ruta, JSON.stringify({ ...c, automatico: { generar: true, publicar: true }, instagram: { ...c.instagram, via: "blotato" }, blotato: { cuentaId: "76431", claveSecreto: "BLOTATO_API_KEY" }, ...cambios(c) }, null, 2));
  return raiz;
}
const agendadoEn = (raiz, sufijo, hora = HORA_UTC) => {
  const p = pieza(sufijo);
  const g = { ...p, cuenta: "sinlinea", destinos: { instagram: { ...p.destinos.instagram, intento: { n: 1, fase: "agendado", inicio: iso, actualizado: iso, contenedorId: "ps-1", via: "blotato", hora, huella: "x", agendaId: "8307575" } } } };
  escribirPost(path.join(raiz, "posts"), g);
  return g;
};

test("(agenda) M2: una cuenta archivada por Blotato con agendados se sigue vigilando: el que no llegó a su hora se cancela; no se agenda ni publica nada más", async () => {
  const raiz = cuentaCon(() => ({ archivada: true, automatico: { generar: false, publicar: false } }));
  const configuracion = cargarConfiguracion(raiz);
  const p = agendadoEn(raiz, "0b01");
  const otro = { ...pieza("0b02"), cuenta: "sinlinea" };
  escribirPost(path.join(raiz, "posts"), otro);
  const f = blotatoFalso(rutasAgendar("NO", { "DELETE /v2/schedules/8307575": { http: 204 } }));
  const r = await publicarCuentas({ configuracion, raiz, ahora, log: silencio, igDe: () => blotato(f), soloCuenta: "sinlinea", porCuenta: true, env: { BLOTATO_API_KEY: CLAVE } });
  assert.equal(r.resultados.sinlinea.motivo, "archivada");
  assert.equal(f.borrados().length, 1, "se cancela la agenda");
  assert.equal(f.posts().length, 0, "archivada: no se agenda nada");
  assert.equal(leer(raiz, p.id).destinos.instagram.intento ?? null, null);
  // Sin agendados: ni siquiera se crea el cliente.
  let creados = 0;
  await publicarCuentas({ configuracion, raiz, ahora, log: silencio, igDe: () => { creados++; return blotato(blotatoFalso({})); }, soloCuenta: "sinlinea", porCuenta: true, env: { BLOTATO_API_KEY: CLAVE } });
  assert.equal(creados, 0);
});

test("(agenda) M2: una cuenta archivada confirma pasada la hora lo que Blotato publicó", async () => {
  const raiz = cuentaCon(() => ({ archivada: true, automatico: { generar: false, publicar: false } }));
  const configuracion = cargarConfiguracion(raiz);
  const p = agendadoEn(raiz, "0b03");
  const f = blotatoFalso({ "GET /v2/posts/ps-1": { status: "published", publicUrl: "https://www.instagram.com/p/arch/" } });
  await publicarCuentas({ configuracion, raiz, ahora: mas(10), log: silencio, igDe: () => blotato(f), soloCuenta: "sinlinea", porCuenta: true, env: { BLOTATO_API_KEY: CLAVE } });
  assert.equal(leer(raiz, p.id).destinos.instagram.publicacion.permalink, "https://www.instagram.com/p/arch/");
});

test("(agenda) M2: una cuenta con agendados vivos cuya vía ya no es Blotato avisa claramente en cada corrida (archivada o no) y no los reenvía", async () => {
  for (const archivada of [false, true]) {
    const raiz = cuentaCon((c) => ({ instagram: { ...c.instagram, via: "graph" }, ...(archivada ? { archivada: true, automatico: { generar: false, publicar: false } } : {}) }));
    const configuracion = cargarConfiguracion(raiz);
    const p = agendadoEn(raiz, archivada ? "0b05" : "0b04");
    for (let i = 0; i < 2; i++) {
      const avisos = [];
      const igDe = () => ({ perfil: async () => ({ username: "sinlinea.pa" }), cuota: async () => ({ usados: 0, limite: 100 }), imagenPublica: async () => true, publicarImagen: async () => { throw new Error("no debe publicar"); } });
      await publicarCuentas({ configuracion, raiz, ahora, log: { info: () => {}, warn: (m) => avisos.push(m), error: (m) => avisos.push(m) }, igDe, soloCuenta: "sinlinea", porCuenta: true, env: { IG_ACCESS_TOKEN: "token-de-prueba", IG_USER_ID: "1" } });
      assert.ok(avisos.some((m) => m.includes(p.id) && /Blotato/.test(m) && /vía|via/.test(m)), `archivada=${archivada} corrida ${i}: ${avisos.join("\n")}`);
    }
    assert.equal(leer(raiz, p.id).destinos.instagram.intento.fase, "agendado");
  }
});
