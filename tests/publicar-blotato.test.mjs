// PUBLICAR por Blotato: el cliente real de src/lib/blotato.mjs con un fetch falso (nunca red real) dentro de ejecutarPublicar.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ejecutarPublicar as ejecutarPublicarReal, publicarCuentas, clienteInstagramDe } from "../src/publicar.mjs";
import { cargarConfig, cargarConfiguracion } from "../src/lib/config.mjs";
import { leerPosts, escribirPost } from "../src/lib/posts.mjs";
import { hashImagen } from "../src/lib/estados.mjs";
import { aprobarDestinos, decidirIncierto, reintentarDestinos } from "../src/lib/destinos.mjs";
import { crearClienteBlotato } from "../src/lib/blotato.mjs";
import { raizConCuentas } from "./ayuda/cuentas.mjs";

const HUELLA = "huella-aprobada";
const HUELLAS = ["a".repeat(40), "b".repeat(40), "c".repeat(40)];
const huellaImagenDe = async (url) => ({ ok: true, sha: /-0(\d)\.jpg$/.test(url) ? HUELLAS[Number(url.match(/-0(\d)\.jpg$/)[1]) - 1] : HUELLA });
const ejecutarPublicar = (args) => ejecutarPublicarReal({ huellaImagenDe, ...args });
const base = JSON.parse(fs.readFileSync("tests/fixtures/post-ejemplo.json", "utf8"));
const ahora = new Date("2026-09-10T20:10:00Z");
const iso = "2026-09-10T19:00:00.000Z";
const silencio = { info: () => {}, warn: () => {}, error: () => {} };
const real = cargarConfig("config.json");
const cfg = { ...real, pages: { baseUrl: "https://u.github.io/sinlinea" }, automatico: { generar: true, publicar: true } };
const CLAVE = "blt_clave-secreta-de-prueba==";
const TEXTO = "Texto IG\n\nFuente: La Prensa\n\n#SinLínea #Panamá #Uno #Dos #Tres #Cuatro #Cinco";

const conImagen = (p) => ({ ...p, imagen: { ruta: `public/img/${p.id}.jpg`, url: `https://u.github.io/sinlinea/img/${p.id}.jpg`, hash: hashImagen(p, 1), version: 1, renderizada: iso } });
const pieza = (sufijo) => aprobarDestinos(conImagen({ ...base, id: base.id.slice(0, -4) + sufijo }), "2026-09-10T14:00:00-05:00", { versiones: { instagram: TEXTO }, imagenSha: HUELLA }, iso);
const diapositivas = [{ titulo: "Uno", texto: "a" }, { titulo: "Dos", texto: "b" }, { titulo: "Tres", texto: "c" }];
const urlDiap = (id, n) => `https://u.github.io/sinlinea/img/${id}-0${n}.jpg`;
function piezaCarrusel(sufijo) {
  const id = base.id.slice(0, -4) + sufijo;
  const p = conImagen({ ...base, id, formato: "carrusel", carrusel: { diapositivas, imagenes: diapositivas.map((_, i) => ({ numero: i + 1, ruta: `public/img/${id}-0${i + 1}.jpg`, url: urlDiap(id, i + 1), hash: `h${i + 1}` })), hash: "hc" } });
  return aprobarDestinos(p, "2026-09-10T14:00:00-05:00", { versiones: { instagram: "Carrusel\n\n#SinLínea" }, imagenSha: HUELLAS[0], imagenesSha: HUELLAS }, iso);
}

function raizCon(posts, tokenInfo = { vence: "2026-11-01" }) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "pubb-"));
  fs.mkdirSync(path.join(raiz, "data/sinlinea"), { recursive: true });
  fs.writeFileSync(path.join(raiz, "data/sinlinea/token-info.json"), JSON.stringify(tokenInfo));
  for (const p of posts) escribirPost(path.join(raiz, "posts"), p);
  return raiz;
}
const leer = (raiz, id) => leerPosts(path.join(raiz, "posts")).find((p) => p.id === id);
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
const fasesIg = (pers) => pers.eventos.filter((e) => e[0] === "guardar").map((e) => e[2]?.destinos?.instagram?.intento).filter(Boolean).map((i) => `${i.fase}:${i.contenedorId || "-"}`);

// Fetch falso de Blotato (y de las imágenes públicas por HEAD). `rutas`: "MÉTODO /ruta" → respuesta, lista o función.
function blotatoFalso(rutas = {}, { alEnviar = null } = {}) {
  const llamadas = [];
  const impl = async (url, op = {}) => {
    const u = new URL(url);
    const metodo = op.method || "GET";
    if (metodo === "HEAD") return { ok: true, status: 200, json: async () => ({}) };
    const clave = `${metodo} ${u.pathname}`;
    llamadas.push({ clave, cuerpo: op.body ? JSON.parse(op.body) : null, headers: op.headers || {} });
    if (clave === "POST /v2/posts" && alEnviar) alEnviar();
    let r = rutas[clave];
    if (Array.isArray(r)) r = r.length > 1 ? r.shift() : r[0];
    if (typeof r === "function") r = await r();
    if (r === undefined) return { ok: false, status: 404, json: async () => ({ message: "no encontrado" }) };
    const status = r.http || 200;
    const json = r.http ? r.json : r;
    return { ok: status < 300, status, json: async () => json };
  };
  return { impl, llamadas, envios: () => llamadas.filter((l) => l.clave === "POST /v2/posts") };
}
const CUENTAS = { items: [{ id: "76431", platform: "instagram", username: "sinlinea.pa" }] };
const blotato = (f, extra = {}) => crearClienteBlotato({ clave: CLAVE, cuentaId: "76431", usuarioEsperado: "@sinlinea.pa", fetchImpl: f.impl, esperar: async () => {}, log: silencio, consultas: 3, ...extra });

test("(blotato) PUBLICAR una imagen: identidad por /users/me/accounts, fase «enviando» subida ANTES del POST, postSubmissionId subido en cuanto llega, y publicado con el enlace de Blotato", async () => {
  const p = pieza("0b01");
  const raiz = raizCon([p]);
  const pers = persistenciaSimulada(raiz);
  let remotoAlEnviar = null;
  const f = blotatoFalso({
    "GET /v2/users/me/accounts": CUENTAS,
    "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-1" } },
    "GET /v2/posts/ps-1": [{ status: "in-progress" }, { status: "published", publicUrl: "https://www.instagram.com/p/abc/" }],
  }, { alEnviar: () => { remotoAlEnviar = structuredClone(pers.remoto.get(`posts/${p.id}.json`)); } });
  const avisos = [];
  const r = await ejecutarPublicar({ config: cfg, raiz, ahora, ig: blotato(f, { log: { info: () => {}, warn: (m) => avisos.push(m) } }), persistencia: pers, log: { info: () => {}, warn: (m) => avisos.push(m) } });
  assert.deepEqual(r.publicados, [p.id]);
  assert.equal(r.identidad, "ok");
  assert.equal(remotoAlEnviar.destinos.instagram.intento.fase, "enviando", "la fase enviando está en el remoto antes de crear la publicación");
  assert.deepEqual(fasesIg(pers), ["reservado:-", "enviando:-", "enviando:ps-1"]);
  const g = leer(raiz, p.id);
  assert.equal(g.estado, "publicado");
  assert.equal(g.destinos.instagram.publicacion.id, "ps-1");
  assert.equal(g.destinos.instagram.publicacion.permalink, "https://www.instagram.com/p/abc/");
  const envio = f.envios();
  assert.equal(envio.length, 1);
  assert.equal(envio[0].cuerpo.post.accountId, "76431");
  assert.equal(envio[0].cuerpo.post.content.text, "Texto IG\n\nFuente: La Prensa\n\n#SinLínea #Panamá #Uno #Dos #Tres", "como máximo 5 hashtags");
  assert.deepEqual(envio[0].cuerpo.post.content.mediaUrls, [p.imagen.url]);
  assert.ok(avisos.some((m) => /5 hashtags/.test(m)));
  assert.equal(avisos.some((m) => /token/i.test(m)), false, "sin avisos de token de Meta");
  assert.equal(JSON.stringify(pers.eventos).includes(CLAVE), false);
});

test("(blotato) PUBLICAR un carrusel: las diapositivas en orden en un solo envío", async () => {
  const p = piezaCarrusel("0b02");
  const raiz = raizCon([p]);
  const f = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-c" } }, "GET /v2/posts/ps-c": { status: "published", publicUrl: "https://www.instagram.com/p/car/" } });
  const r = await ejecutarPublicar({ config: cfg, raiz, ahora, ig: blotato(f), persistencia: persistenciaSimulada(raiz), log: silencio });
  assert.deepEqual(r.publicados, [p.id]);
  assert.deepEqual(f.envios()[0].cuerpo.post.content.mediaUrls, [1, 2, 3].map((n) => urlDiap(p.id, n)));
  assert.equal(leer(raiz, p.id).destinos.instagram.publicacion.permalink, "https://www.instagram.com/p/car/");
});

test("(blotato) failed → error de destino con el errorMessage; Reintentar vuelve a enviar (el intento fallido no bloquea)", async () => {
  const p = pieza("0b03");
  const raiz = raizCon([p]);
  const f = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-f" } }, "GET /v2/posts/ps-f": { status: "failed", errorMessage: "The image aspect ratio is not supported" } });
  const r = await ejecutarPublicar({ config: cfg, raiz, ahora, ig: blotato(f), persistencia: persistenciaSimulada(raiz), log: silencio });
  assert.deepEqual(r.errores, [p.id]);
  const g = leer(raiz, p.id);
  assert.equal(g.destinos.instagram.estado, "error");
  assert.match(g.destinos.instagram.error.mensaje, /aspect ratio/);
  assert.equal(g.destinos.instagram.ultimoIntento.contenedorId, "ps-f");
  escribirPost(path.join(raiz, "posts"), reintentarDestinos(g, iso));
  const f2 = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "GET /v2/posts/ps-f": { status: "failed", errorMessage: "x" }, "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-f2" } }, "GET /v2/posts/ps-f2": { status: "published", publicUrl: "https://www.instagram.com/p/ok/" } });
  const r2 = await ejecutarPublicar({ config: cfg, raiz, ahora, ig: blotato(f2), persistencia: persistenciaSimulada(raiz), log: silencio });
  assert.deepEqual(r2.publicados, [p.id]);
  assert.equal(f2.envios().length, 1);
});

test("(blotato) sin confirmación a tiempo → incierto con contenedorId = postSubmissionId; la corrida siguiente reconcilia sin reenviar: published → publicado, failed → error, in-progress → sigue incierto", async () => {
  for (const [estado, esperado] of [[{ status: "published", publicUrl: "https://www.instagram.com/p/tarde/" }, "publicado"], [{ status: "failed", errorMessage: "Instagram rejected it" }, "error"], [{ status: "in-progress" }, "incierto"]]) {
    const p = pieza("0b04");
    const raiz = raizCon([p]);
    const f = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-x" } }, "GET /v2/posts/ps-x": { status: "in-progress" } });
    const r = await ejecutarPublicar({ config: cfg, raiz, ahora, ig: blotato(f), persistencia: persistenciaSimulada(raiz), log: silencio });
    assert.deepEqual(r.inciertos, [p.id]);
    const g = leer(raiz, p.id);
    assert.equal(g.destinos.instagram.estado, "incierto");
    assert.equal(g.destinos.instagram.intento.contenedorId, "ps-x", "la evidencia para reconciliar es el postSubmissionId");
    assert.equal(g.destinos.instagram.intento.fase, "enviando");
    const f2 = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "GET /v2/posts/ps-x": estado, "POST /v2/posts": { http: 201, json: { postSubmissionId: "NO" } } });
    const r2 = await ejecutarPublicar({ config: cfg, raiz, ahora, ig: blotato(f2), persistencia: persistenciaSimulada(raiz), log: silencio });
    assert.equal(f2.envios().length, 0, `${estado.status}: nunca se reenvía`);
    const d = leer(raiz, p.id).destinos.instagram;
    assert.equal(d.estado, esperado, estado.status);
    if (esperado === "publicado") { assert.equal(d.publicacion.id, "ps-x"); assert.equal(d.publicacion.permalink, "https://www.instagram.com/p/tarde/"); assert.deepEqual(r2.publicados, [p.id]); }
    if (esperado === "error") { assert.match(d.error.mensaje, /Instagram rejected it/); assert.deepEqual(r2.errores, [p.id]); }
    if (esperado === "incierto") { assert.equal(d.intento.contenedorId, "ps-x"); assert.deepEqual(r2.inciertos, [p.id]); }
  }
});

test("(blotato) corte de red al enviar → incierto sin id (sin evidencia): nunca se reenvía solo; con la decisión «volver a pendiente» del operador sí se envía", async () => {
  const p = pieza("0b05");
  const raiz = raizCon([p]);
  const f = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "POST /v2/posts": () => { throw new TypeError("fetch failed"); } });
  const r = await ejecutarPublicar({ config: cfg, raiz, ahora, ig: blotato(f), persistencia: persistenciaSimulada(raiz), log: silencio });
  assert.deepEqual(r.inciertos, [p.id]);
  let g = leer(raiz, p.id);
  assert.equal(g.destinos.instagram.intento.fase, "enviando");
  assert.equal(g.destinos.instagram.intento.contenedorId, null);
  const f2 = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "POST /v2/posts": { http: 201, json: { postSubmissionId: "NO" } } });
  const r2 = await ejecutarPublicar({ config: cfg, raiz, ahora, ig: blotato(f2), persistencia: persistenciaSimulada(raiz), log: silencio });
  assert.equal(f2.envios().length, 0, "sin evidencia no se reenvía");
  assert.deepEqual(r2.inciertos, [p.id]);
  assert.match(leer(raiz, p.id).destinos.instagram.intento.incierto.motivo, /sin evidencia|panel/);
  // El operador comprueba la cuenta y decide «volver a pendiente»: la corrida siguiente envía.
  g = leer(raiz, p.id);
  escribirPost(path.join(raiz, "posts"), decidirIncierto(g, "instagram", "pendiente", {}, iso));
  const f3 = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-ok" } }, "GET /v2/posts/ps-ok": { status: "published", publicUrl: "https://www.instagram.com/p/ok/" } });
  const r3 = await ejecutarPublicar({ config: cfg, raiz, ahora, ig: blotato(f3), persistencia: persistenciaSimulada(raiz), log: silencio });
  assert.deepEqual(r3.publicados, [p.id]);
  assert.equal(f3.envios().length, 1);
});

test("(blotato) un incierto con id que el operador devuelve a pendiente: si Blotato lo da por publicado se reconcilia; si sigue «in-progress» manda la decisión del operador", async () => {
  const p = pieza("0b06");
  const raiz = raizCon([p]);
  await ejecutarPublicar({ config: cfg, raiz, ahora, ig: blotato(blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-y" } }, "GET /v2/posts/ps-y": { status: "in-progress" } })), persistencia: persistenciaSimulada(raiz), log: silencio });
  escribirPost(path.join(raiz, "posts"), decidirIncierto(leer(raiz, p.id), "instagram", "pendiente", {}, iso));
  const f = blotatoFalso({ "GET /v2/users/me/accounts": CUENTAS, "GET /v2/posts/ps-y": { status: "in-progress" }, "POST /v2/posts": { http: 201, json: { postSubmissionId: "ps-z" } }, "GET /v2/posts/ps-z": { status: "published", publicUrl: "https://www.instagram.com/p/z/" } });
  const r = await ejecutarPublicar({ config: cfg, raiz, ahora, ig: blotato(f), persistencia: persistenciaSimulada(raiz), log: silencio });
  assert.deepEqual(r.publicados, [p.id]);
  assert.equal(f.envios().length, 1);
});

test("(blotato) identidad: usuario distinto, cuenta no conectada o clave rechazada (401) → no se publica en Instagram y la clave no sale en ningún mensaje", async () => {
  const casos = [
    [{ items: [{ id: "76431", platform: "instagram", username: "impostor" }] }, /@impostor/],
    [{ items: [{ id: "999", platform: "instagram", username: "otra" }] }, /76431/],
    [{ http: 401, json: { message: `invalid key ${CLAVE}` } }, /401|clave/],
  ];
  for (const [respuesta, patron] of casos) {
    const p = pieza("0b07");
    const raiz = raizCon([p]);
    const f = blotatoFalso({ "GET /v2/users/me/accounts": respuesta, "POST /v2/posts": { http: 201, json: { postSubmissionId: "NO" } } });
    const avisos = [];
    const r = await ejecutarPublicar({ config: cfg, raiz, ahora, ig: blotato(f), persistencia: persistenciaSimulada(raiz), log: { info: () => {}, warn: (m) => avisos.push(m) } });
    assert.equal(f.envios().length, 0);
    assert.deepEqual(r.publicados, []);
    assert.match(r.identidad, patron);
    assert.equal(leer(raiz, p.id).destinos.instagram.estado, "pendiente");
    assert.equal([...avisos, r.identidad].join("\n").includes(CLAVE), false);
  }
});

test("(blotato) avisos de token: una cuenta por Blotato no avisa del vencimiento del token de Meta; una cuenta graph sí", async () => {
  const graph = { ...cfg, instagram: { apiVersion: cfg.instagram.apiVersion, origen: "repositorio" } };
  delete graph.blotato;
  for (const [config, avisa] of [[cfg, false], [graph, true]]) {
    const raiz = raizCon([], { vence: "2026-09-12" });
    const avisos = [];
    await ejecutarPublicar({ config, raiz, ahora, ig: null, log: { info: () => {}, warn: (m) => avisos.push(m) } });
    assert.equal(avisos.some((m) => /token/i.test(m)), avisa);
  }
});

test("(blotato) publicarCuentas: la cuenta por Blotato recibe SOLO su clave (BLOTATO_API_KEY en el job por cuenta) y crea el cliente de Blotato; sin la clave falla nombrándola; las graph siguen con IG_*", async () => {
  const raiz = raizConCuentas({ cuentas: ["sinlinea", "luiseskivelgolcher"], prefijo: "pub-blt-" });
  const ruta = path.join(raiz, "cuentas/sinlinea/config.json");
  const c = JSON.parse(fs.readFileSync(ruta, "utf8"));
  fs.writeFileSync(ruta, JSON.stringify({ ...c, instagram: { ...c.instagram, via: "blotato" }, blotato: { cuentaId: "76431", claveSecreto: "BLOTATO_API_KEY" } }, null, 2));
  const configuracion = cargarConfiguracion(raiz);
  const recibidos = [];
  const igDe = (config, secretos) => { recibidos.push([config.cuenta, secretos]); return { cuota: async () => ({ usados: 0, limite: 100 }), imagenPublica: async () => true }; };
  const env = { BLOTATO_API_KEY: CLAVE, IG_ACCESS_TOKEN: "IGAA" + "t".repeat(30), IG_USER_ID: "1784" };
  await publicarCuentas({ configuracion, raiz, ahora, log: silencio, igDe, soloCuenta: "sinlinea", porCuenta: true, env });
  assert.deepEqual(recibidos, [["sinlinea", { clave: CLAVE }]]);
  const sin = await publicarCuentas({ configuracion, raiz, ahora, log: silencio, igDe, soloCuenta: "sinlinea", porCuenta: true, env: { IG_ACCESS_TOKEN: "x", IG_USER_ID: "1" } });
  assert.match(sin.resultados.sinlinea.error, /BLOTATO_API_KEY/);
  // El cliente que crea main(): Blotato para via blotato, Graph para las demás; dry-run sin clave → cliente falso.
  const sl = configuracion.cuentas.find((x) => x.cuenta === "sinlinea");
  const luis = configuracion.cuentas.find((x) => x.cuenta === "luiseskivelgolcher");
  const cb = clienteInstagramDe(sl, { clave: CLAVE });
  assert.equal(cb.envioEnUnPaso, true);
  const cg = clienteInstagramDe(luis, { token: "t", usuarioId: "1" });
  assert.equal(typeof cg.crearContenedor, "function");
  assert.equal(cg.envioEnUnPaso, undefined);
  const falso = clienteInstagramDe(sl, null, { dryRun: true, env: {} });
  assert.deepEqual(await falso.cuota(), { usados: 0, limite: 100 });
});
