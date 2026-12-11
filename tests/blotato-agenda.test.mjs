// Agenda en Blotato (docs/superpowers/specs/2026-12-11-blotato-agenda-design.md): el cliente agenda la publicación con
// scheduledTime en la RAÍZ del cuerpo, encuentra su agenda en GET /schedules, la cancela con DELETE y busca la
// publicación ya hecha en GET /posts. Nunca red real: fetch falso.
import { test } from "node:test";
import assert from "node:assert/strict";
import { crearClienteBlotato } from "../src/lib/blotato.mjs";
import { esIncierto } from "../src/lib/incierto.mjs";

const CLAVE = "blt_clave-secreta+de/prueba==";
const respuesta = (status, json) => ({ ok: status >= 200 && status < 300, status, json: async () => json });
function blotatoFalso(rutas = {}) {
  const llamadas = [];
  const impl = async (url, opciones = {}) => {
    const u = new URL(url);
    const metodo = opciones.method || "GET";
    const clave = `${metodo} ${u.pathname}`;
    llamadas.push({ clave, url, query: u.searchParams, headers: opciones.headers || {}, cuerpo: opciones.body ? JSON.parse(opciones.body) : null, signal: opciones.signal });
    let r = rutas[clave];
    if (Array.isArray(r)) r = r.length > 1 ? r.shift() : r[0];
    if (typeof r === "function") r = await r(u, opciones);
    if (r === undefined) return respuesta(404, { message: `sin respuesta simulada para ${clave}` });
    return r.http ? respuesta(r.http, r.json ?? {}) : respuesta(200, r);
  };
  return { impl, llamadas };
}
const avisos = [];
const log = { info: () => {}, warn: (m) => avisos.push(m) };
const cliente = (f) => crearClienteBlotato({ clave: CLAVE, cuentaId: "76431", fetchImpl: f.impl, esperar: async () => {}, log });
const sinClave = (texto) => !String(texto).includes(CLAVE) && !String(texto).includes("clave-secreta");
const HORA = "2026-12-11T17:00:00.000Z"; // 12:00 en Panamá

test("(agenda) agendarPublicacion: scheduledTime va en la RAÍZ del cuerpo (hermano de post, no dentro), mismo recorte a 5 hashtags; 201 → { postSubmissionId, hora }", async () => {
  const f = blotatoFalso({ "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-a", scheduledTime: HORA } } });
  avisos.length = 0;
  const r = await cliente(f).agendarPublicacion({ imageUrls: ["https://u/img/1.jpg"], texto: "Hola #A #B #C #D #E #F", hora: "2026-12-11T12:00:00-05:00" });
  assert.deepEqual(r, { postSubmissionId: "ps-a", hora: HORA });
  const c = f.llamadas[0].cuerpo;
  assert.equal(c.scheduledTime, HORA, "ISO UTC en la raíz");
  assert.equal(c.post.scheduledTime, undefined, "dentro de post se ignora y publicaría YA");
  assert.equal(c.post.accountId, "76431");
  assert.equal(c.post.content.text, "Hola #A #B #C #D #E");
  assert.deepEqual(c.post.content.mediaUrls, ["https://u/img/1.jpg"]);
  assert.equal(c.post.target.targetType, "instagram");
  assert.ok(avisos.some((m) => /5 hashtags/.test(m)));
  assert.ok(f.llamadas[0].signal, "con tiempo máximo");
  // Una sola imagen por imageUrl y un carrusel por hijos (lista de URLs) también valen.
  const f2 = blotatoFalso({ "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-b" } } });
  assert.deepEqual(await cliente(f2).agendarPublicacion({ imageUrl: "https://u/1.jpg", texto: "x", hora: HORA }), { postSubmissionId: "ps-b", hora: HORA });
  await cliente(f2).agendarPublicacion({ hijos: ["https://u/1.jpg", "https://u/2.jpg"], texto: "x", hora: HORA });
  assert.deepEqual(f2.llamadas[1].cuerpo.post.content.mediaUrls, ["https://u/1.jpg", "https://u/2.jpg"]);
  await assert.rejects(cliente(f2).agendarPublicacion({ imageUrl: "https://u/1.jpg", texto: "x", hora: "mañana" }), /hora/i);
});

test("(agenda) agendarPublicacion: corte de red o 5xx tras el POST → incierto (nunca se repite); 4xx → error claro; error de medio → una re-subida por /media", async () => {
  const red = blotatoFalso({ "POST /v2/posts": () => { throw new TypeError("fetch failed"); } });
  await assert.rejects(cliente(red).agendarPublicacion({ imageUrl: "https://u/1.jpg", texto: "x", hora: HORA }), (e) => esIncierto(e) && sinClave(e.message));
  assert.equal(red.llamadas.length, 1, "sin reintento ciego");
  const cinco = blotatoFalso({ "POST /v2/posts": { http: 502, json: { message: "bad gateway" } } });
  await assert.rejects(cliente(cinco).agendarPublicacion({ imageUrl: "https://u/1.jpg", texto: "x", hora: HORA }), (e) => esIncierto(e));
  const cuatro = blotatoFalso({ "POST /v2/posts": { http: 422, json: { message: "scheduledTime must be in the future" } } });
  await assert.rejects(cliente(cuatro).agendarPublicacion({ imageUrl: "https://u/1.jpg", texto: "x", hora: HORA }), (e) => !esIncierto(e) && /422/.test(e.message));
  const medio = blotatoFalso({
    "POST /v2/posts": [{ http: 400, json: { message: "media could not be fetched", code: 90009 } }, { http: 201, json: { postSubmissionId: "ps-m" } }],
    "POST /v2/media": { url: "https://blotato/alojada.jpg" },
  });
  const r = await cliente(medio).agendarPublicacion({ imageUrl: "https://u/1.jpg", texto: "x", hora: HORA });
  assert.equal(r.postSubmissionId, "ps-m");
  const posts = medio.llamadas.filter((l) => l.clave === "POST /v2/posts");
  assert.deepEqual(posts[1].cuerpo.post.content.mediaUrls, ["https://blotato/alojada.jpg"]);
  assert.equal(posts[1].cuerpo.scheduledTime, HORA, "la re-subida conserva la agenda");
  const sinId = blotatoFalso({ "POST /v2/posts": { http: 201, json: {} } });
  await assert.rejects(cliente(sinId).agendarPublicacion({ imageUrl: "https://u/1.jpg", texto: "x", hora: HORA }), (e) => esIncierto(e));
});

test("(agenda) buscarAgenda: pagina GET /schedules (≤ 5 páginas) y enlaza por cuenta y mismo instante; para al pasar la hora; null si no está", async () => {
  const pagina1 = { items: [
    { id: 8307570, scheduledAt: "2026-12-11T14:30:00.000Z", account: { id: "76431" } },
    { id: 8307571, scheduledAt: HORA, account: { id: "999" } },
  ], cursor: "c2" };
  // (I1) Tras encontrarla se sigue hasta pasar la hora o acabar la lista: otra agenda en el mismo instante la haría ambigua.
  const pagina2 = { items: [{ id: 8307575, scheduledAt: "2026-12-11T17:00:00Z", account: { id: 76431 } }, { id: 8307580, scheduledAt: "2026-12-11T18:00:00Z", account: { id: 76431 } }], cursor: "c3" };
  const f = blotatoFalso({ "GET /v2/schedules": (u) => (u.searchParams.get("cursor") === "c2" ? pagina2 : pagina1) });
  assert.equal(await cliente(f).buscarAgenda({ hora: "2026-12-11T12:00:00-05:00" }), "8307575");
  assert.equal(f.llamadas[0].query.get("limit"), "50");
  assert.equal(f.llamadas.length, 2);
  // Ya pasó la hora buscada en la lista (orden ascendente): no se sigue paginando.
  const pasada = blotatoFalso({ "GET /v2/schedules": { items: [{ id: 1, scheduledAt: "2026-12-11T18:00:00Z", account: { id: "76431" } }], cursor: "c2" } });
  assert.equal(await cliente(pasada).buscarAgenda({ hora: HORA }), null);
  assert.equal(pasada.llamadas.length, 1);
  // Como mucho 5 páginas.
  const infinita = blotatoFalso({ "GET /v2/schedules": { items: [{ id: 1, scheduledAt: "2026-12-11T10:00:00Z", account: { id: "76431" } }], cursor: "otra" } });
  assert.equal(await cliente(infinita).buscarAgenda({ hora: HORA }), null);
  assert.equal(infinita.llamadas.length, 5);
  const vacia = blotatoFalso({ "GET /v2/schedules": { items: [] } });
  assert.equal(await cliente(vacia).buscarAgenda({ hora: HORA }), null);
  const caida = blotatoFalso({ "GET /v2/schedules": { http: 500, json: { message: `boom ${CLAVE}` } } });
  await assert.rejects(cliente(caida).buscarAgenda({ hora: HORA }), (e) => sinClave(e.message));
});

test("(agenda) cancelarAgenda: 204 → cancelada; 404 → no-existe; otro error lanza (sin la clave)", async () => {
  const f = blotatoFalso({ "DELETE /v2/schedules/8307575": { http: 204 } });
  assert.equal(await cliente(f).cancelarAgenda("8307575"), "cancelada");
  assert.equal(f.llamadas[0].headers["blotato-api-key"], CLAVE);
  assert.equal(await cliente(blotatoFalso({})).cancelarAgenda("1"), "no-existe");
  await assert.rejects(cliente(blotatoFalso({ "DELETE /v2/schedules/1": { http: 500, json: { message: `x ${CLAVE}` } } })).cancelarAgenda("1"), (e) => sinClave(e.message) && /500/.test(e.message));
  await assert.rejects(cliente(blotatoFalso({ "DELETE /v2/schedules/1": () => { throw new TypeError("fetch failed"); } })).cancelarAgenda("1"), /contactar/);
  await assert.rejects(cliente(blotatoFalso({})).cancelarAgenda(""), /id/);
});

test("(agenda) buscarPublicado: GET /posts en [hora − 1 h, hora + 6 h] de Instagram, solo la cuenta y el comienzo del texto; el más cercano a la hora; published/failed/null", async () => {
  const texto = "Sube el pasaje del Metro\n\nFuente: La Prensa\n\n#SinLínea";
  const items = [
    { id: "a", postTime: "2026-12-11T19:30:00Z", platform: "instagram", text: "Otra noticia", account: { id: "76431" }, state: { type: "published", postUrl: "https://www.instagram.com/p/otra/" } },
    { id: "b", postTime: "2026-12-11T17:20:00Z", platform: "instagram", text: "Sube  el pasaje del metro\n\nFuente: La Prensa", account: { id: "76431" }, state: { type: "published", postUrl: "https://www.instagram.com/p/tarde/" } },
    { id: "c", postTime: "2026-12-11T17:00:30Z", platform: "instagram", text: texto, account: { id: "76431" }, state: { type: "published", postUrl: "https://www.instagram.com/p/hora/" } },
    { id: "d", postTime: "2026-12-11T17:00:00Z", platform: "instagram", text: texto, account: { id: "999" }, state: { type: "published", postUrl: "https://www.instagram.com/p/ajena/" } },
  ];
  const f = blotatoFalso({ "GET /v2/posts": { items } });
  assert.deepEqual(await cliente(f).buscarPublicado({ hora: HORA, texto }), { estado: "publicado", url: "https://www.instagram.com/p/hora/" });
  const q = f.llamadas[0].query;
  assert.equal(q.get("since"), "2026-12-11T16:00:00.000Z");
  assert.equal(q.get("until"), "2026-12-11T23:00:00.000Z");
  assert.deepEqual(q.getAll("status"), ["published", "failed"]);
  assert.equal(q.get("platform"), "instagram");
  const fallido = blotatoFalso({ "GET /v2/posts": { items: [{ id: "e", postTime: HORA, platform: "instagram", text: texto, account: { id: "76431" }, state: { type: "failed", errorMessage: "aspect ratio" } }] } });
  assert.deepEqual(await cliente(fallido).buscarPublicado({ hora: HORA, texto }), { estado: "fallido", mensaje: "aspect ratio" });
  const nada = blotatoFalso({ "GET /v2/posts": { items: [items[0], items[3]] } });
  assert.equal(await cliente(nada).buscarPublicado({ hora: HORA, texto }), null);
  const agendado = blotatoFalso({ "GET /v2/posts": { items: [{ ...items[2], state: { type: "scheduled" } }] } });
  assert.equal(await cliente(agendado).buscarPublicado({ hora: HORA, texto }), null, "lo agendado no es evidencia");
});

// I1 (revisión): el enlace agenda ↔ pieza no puede ser solo el instante (dos piezas a la misma hora). Se compara además el
// comienzo del texto del borrador (draft) con el extracto guardado; si hay más de una coincidencia, «ambigua»: no se borra.
test("(agenda) buscarAgenda con extracto: entre varias agendas del mismo instante elige la del mismo comienzo de texto; más de una → ambigua; sin texto legible, solo si es la única", async () => {
  const { esAgendaAmbigua } = await import("../src/lib/blotato.mjs");
  const ag = (id, text, cuenta = "76431") => ({ id, scheduledAt: HORA, account: { id: cuenta }, draft: { accountId: cuenta, content: { text, mediaUrls: [], platform: "instagram" } } });
  const extracto = "Sube el pasaje del Metro\n\nFuente: La Prensa";
  const con = (items) => cliente(blotatoFalso({ "GET /v2/schedules": { items } }));
  assert.equal(await con([ag(1, "Otra noticia distinta de las 12"), ag(2, "Sube  el pasaje del metro\nFuente: La Prensa #SinLínea")]).buscarAgenda({ hora: HORA, extracto }), "2");
  assert.equal(await con([ag(1, "Otra noticia distinta de las 12")]).buscarAgenda({ hora: HORA, extracto }), null, "ninguna con ese texto");
  const doble = await con([ag(1, extracto), ag(2, extracto)]).buscarAgenda({ hora: HORA, extracto });
  assert.equal(esAgendaAmbigua(doble), true);
  assert.deepEqual(doble.ids, ["1", "2"]);
  // Sin texto legible en el borrador: vale si es la única de la cuenta en ese instante; si hay más, ambigua.
  const sinTexto = (id) => ({ id, scheduledAt: HORA, account: { id: "76431" }, draft: {} });
  assert.equal(await con([sinTexto(7)]).buscarAgenda({ hora: HORA, extracto }), "7");
  assert.equal(esAgendaAmbigua(await con([sinTexto(7), sinTexto(8)]).buscarAgenda({ hora: HORA, extracto })), true);
  assert.equal(esAgendaAmbigua(await con([sinTexto(7), ag(8, "Otra noticia distinta de las 12")]).buscarAgenda({ hora: HORA, extracto })), true);
  // Sin extracto (intentos viejos): la única del instante, o ambigua si hay varias.
  assert.equal(await con([ag(1, "x")]).buscarAgenda({ hora: HORA }), "1");
  assert.equal(esAgendaAmbigua(await con([ag(1, "x"), ag(2, "y")]).buscarAgenda({ hora: HORA })), true);
  assert.equal(esAgendaAmbigua("8307575"), false);
  assert.equal(esAgendaAmbigua(null), false);
});

// M5 (revisión): la hora del intento es la que Blotato devuelve en el 201 (scheduledTime), no la pedida.
test("(agenda) M5: agendarPublicacion devuelve como hora el scheduledTime del 201 (ISO UTC); sin él, la pedida", async () => {
  const f = blotatoFalso({ "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-a", scheduledTime: "2026-12-11T12:03:00-05:00" } } });
  assert.deepEqual(await cliente(f).agendarPublicacion({ imageUrl: "https://u/1.jpg", texto: "x", hora: HORA }), { postSubmissionId: "ps-a", hora: "2026-12-11T17:03:00.000Z" });
  const g = blotatoFalso({ "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-b", scheduledTime: "pronto" } } });
  assert.deepEqual(await cliente(g).agendarPublicacion({ imageUrl: "https://u/1.jpg", texto: "x", hora: HORA }), { postSubmissionId: "ps-b", hora: HORA });
});
