import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ejecutarGenerar, generarCuentas } from "../src/generar.mjs";
import { cargarConfiguracion } from "../src/lib/config.mjs";
import { raizConCuentas } from "./ayuda/cuentas.mjs";
import { cargarConfig } from "../src/lib/config.mjs";
import { leerPosts, escribirPost } from "../src/lib/posts.mjs";
import { cargarVistas } from "../src/lib/seen.mjs";

const xml = fs.readFileSync("tests/fixtures/laprensa.xml", "utf8");
const portada = fs.readFileSync("tests/fixtures/laestrella-portada.html", "utf8");
const articulo = fs.readFileSync("tests/fixtures/laestrella-articulo.html", "utf8");
const ahora = new Date("2026-09-07T19:20:31Z");

function raizTemporal({ cuentas = ["sinlinea"] } = {}) {
  const raiz = raizConCuentas({ cuentas, global: { pages: { baseUrl: "https://prueba.github.io/sinlinea" } }, prefijo: "sinlinea-" });
  for (const c of cuentas) fs.writeFileSync(path.join(raiz, "data", c, "seen.json"), '{ "urls": {} }\n');
  return raiz;
}

const fetchText = async (url) => {
  if (url.includes("prensa.com/arc")) return xml;
  if (url === "https://www.laestrella.com.pa/") return portada;
  return articulo;
};

function clientFalso(indices) {
  return { messages: { parse: async (p) => ({
    stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 },
    parsed_output: { descartados: [], seleccion: indices.map((i, k) => ({
      indiceCandidato: i, categoria: "SOCIEDAD", titular: `Titular ${k}`, bajada: "Bajada", caption: "Caption", hashtags: ["#Panamá"], relevancia: 1 - k / 10, motivo: "m", escena: "Estación de bomberos de Panamá",
    })) },
  }) } };
}

const ilustradorFalso = () => ({ llamadas: [], async generar(d) { this.llamadas.push(d); return Buffer.from("ffd8ffd9", "hex"); } });

const renderOkFalso = async (post) => ({ ruta: `public/img/${post.id}.jpg`, url: `https://x/img/${post.id}.jpg`, hash: "0".repeat(16), version: 1, renderizada: ahora.toISOString() });
const log = { info: () => {}, warn: () => {} };

test("crea borradores, marca todas las URLs candidatas como vistas y rota variantes", async () => {
  const raiz = raizTemporal();
  const config = cargarConfig(path.join(raiz, "config.json"));
  const r = await ejecutarGenerar({ config, raiz, ahora, fetchText, client: clientFalso([0, 1]), render: renderOkFalso, log });
  assert.equal(r.motivo, "ok");
  assert.equal(r.creados.length, 2);
  const posts = leerPosts(path.join(raiz, "posts"));
  assert.equal(posts.length, 2);
  assert.deepEqual(posts.map((p) => p.variante).sort(), ["amarillo", "negro"]);
  assert.ok(posts.every((p) => p.estado === "borrador" && p.imagen?.hash));
  const vistas = cargarVistas(path.join(raiz, "data/sinlinea/seen.json"));
  assert.ok(Object.keys(vistas.urls).length >= 3, "marca elegidos y no elegidos");
  const otra = await ejecutarGenerar({ config, raiz, ahora, fetchText, client: clientFalso([0]), render: renderOkFalso, log });
  assert.equal(otra.motivo, "sin-candidatos");
});

test("respeta el cupo diario y no llama a Claude si está agotado", async () => {
  const raiz = raizTemporal();
  const config = cargarConfig(path.join(raiz, "config.json"));
  config.generar.maxBorradoresPorDia = 1;
  let llamadas = 0;
  const client = { messages: { parse: async (p) => { llamadas++; return clientFalso([0, 1]).messages.parse(p); } } };
  const r = await ejecutarGenerar({ config, raiz, ahora, fetchText, client, render: renderOkFalso, log });
  assert.equal(r.creados.length, 1);
  const r2 = await ejecutarGenerar({ config, raiz, ahora, fetchText, client, render: renderOkFalso, log });
  assert.equal(r2.motivo, "cupo");
  assert.equal(llamadas, 1);
});

test("si el render falla el post queda en error de render", async () => {
  const raiz = raizTemporal();
  const config = cargarConfig(path.join(raiz, "config.json"));
  const render = async () => { throw new Error("chromium caído"); };
  const r = await ejecutarGenerar({ config, raiz, ahora, fetchText, client: clientFalso([0]), render, log });
  assert.equal(r.creados[0].estado, "error");
  assert.equal(r.creados[0].error.paso, "render");
  assert.match(r.creados[0].error.mensaje, /chromium/);
});

test("dry-run escribe en temp/ y no toca posts ni seen", async () => {
  const raiz = raizTemporal();
  const config = cargarConfig(path.join(raiz, "config.json"));
  const r = await ejecutarGenerar({ config, raiz, ahora, fetchText, client: clientFalso([0]), render: renderOkFalso, log, dryRun: true });
  assert.equal(r.creados.length, 1);
  assert.equal(leerPosts(path.join(raiz, "posts")).length, 0);
  assert.equal(leerPosts(path.join(raiz, "temp/dry-run/posts")).length, 1);
  assert.deepEqual(cargarVistas(path.join(raiz, "data/sinlinea/seen.json")), { urls: {} });
});

test("tres posts en la misma corrida usan las tres variantes", async () => {
  const raiz = raizTemporal();
  const config = cargarConfig(path.join(raiz, "config.json"));
  config.generar.maxPorCorrida = 3;
  const r = await ejecutarGenerar({ config, raiz, ahora, fetchText, client: clientFalso([0, 1, 2]), render: renderOkFalso, log });
  assert.deepEqual(r.creados.map((p) => p.variante), ["negro", "amarillo", "rojo"]);
});

test("se niega a generar mientras pages.baseUrl tenga el valor CAMBIAR", async () => {
  const raiz = raizTemporal();
  const config = cargarConfig(path.join(raiz, "config.json"));
  config.pages.baseUrl = "https://CAMBIAR.github.io/sinlinea";
  await assert.rejects(() => ejecutarGenerar({ config, raiz, ahora, fetchText, client: clientFalso([0]), render: renderOkFalso, log }), /CAMBIAR/);
});

test("con ilustrador, el post nace con ilustración usada y archivo guardado", async () => {
  const raiz = raizTemporal();
  const config = cargarConfig(path.join(raiz, "config.json"));
  const guardadas = [];
  const guardar = async (buf, ruta) => { guardadas.push(ruta); fs.mkdirSync(path.dirname(ruta), { recursive: true }); fs.writeFileSync(ruta, buf); };
  const il = ilustradorFalso();
  const r = await ejecutarGenerar({ config, raiz, ahora, fetchText, client: clientFalso([0]), render: renderOkFalso, log, ilustrador: il, guardar });
  const p = r.creados[0];
  assert.equal(il.llamadas[0], "Estación de bomberos de Panamá");
  assert.equal(p.ilustracion.usar, true);
  assert.equal(p.ilustracion.ruta, `public/ilus/${p.id}.jpg`);
  assert.equal(p.ilustracion.proveedor, "gemini");
  assert.ok(fs.existsSync(path.join(raiz, p.ilustracion.ruta)));
});

test("si la ilustración falla, el post sale con usar=false y error, y sin ilustrador no se llama", async () => {
  const raiz = raizTemporal();
  const config = cargarConfig(path.join(raiz, "config.json"));
  const il = { async generar() { throw new Error("Gemini respondió 429: quota"); } };
  const r = await ejecutarGenerar({ config, raiz, ahora, fetchText, client: clientFalso([0]), render: renderOkFalso, log, ilustrador: il });
  assert.equal(r.creados[0].ilustracion.usar, false);
  assert.match(r.creados[0].ilustracion.error.mensaje, /429/);
  assert.equal(r.creados[0].estado, "borrador");
  const raiz2 = raizTemporal();
  const r2 = await ejecutarGenerar({ config: cargarConfig(path.join(raiz2, "config.json")), raiz: raiz2, ahora, fetchText, client: clientFalso([0]), render: renderOkFalso, log });
  assert.equal(r2.creados[0].ilustracion.usar, false);
  assert.equal(r2.creados[0].ilustracion.error, null);
});

test("si Claude entrega un titular de más de 65 caracteres, GENERAR pide uno corto y renderiza ese", async () => {
  const raiz = raizTemporal();
  const config = cargarConfig(path.join(raiz, "config.json"));
  const client = { messages: { parse: async () => ({
    stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 },
    parsed_output: { descartados: [], seleccion: [{ indiceCandidato: 0, categoria: "SOCIEDAD", titular: "Un titular larguísimo que se pasa de los sesenta y cinco caracteres permitidos por la plantilla", bajada: "Bajada", caption: "Caption", hashtags: ["#Panamá"], relevancia: 1, motivo: "m", escena: "Estación de bomberos de Panamá" }] },
  }) } };
  const acortados = [];
  const acortar = async (a) => { acortados.push(a); return { titular: "Titular corto para la imagen", bajada: "Bajada" }; };
  const r = await ejecutarGenerar({ config, raiz, ahora, fetchText, client, render: renderOkFalso, log, acortar });
  assert.equal(r.creados.length, 1);
  assert.equal(r.creados[0].titular, "Titular corto para la imagen");
  assert.equal(r.creados[0].estado, "borrador");
  assert.equal(acortados.length, 1);
  assert.match(acortados[0].motivo, /caracteres/);
  assert.equal(leerPosts(path.join(raiz, "posts"))[0].titular, "Titular corto para la imagen");
});

test("si el render avisa que el titular no cabe en 3 líneas, GENERAR acorta y vuelve a renderizar", async () => {
  const raiz = raizTemporal();
  const config = cargarConfig(path.join(raiz, "config.json"));
  const render = async (post) => {
    if (post.titular === "Titular 0") throw Object.assign(new Error("El titular no cabe en 3 líneas"), { code: "TEXTO_NO_CABE", campo: "titular" });
    return renderOkFalso(post);
  };
  const r = await ejecutarGenerar({ config, raiz, ahora, fetchText, client: clientFalso([0]), render, log, acortar: async () => ({ titular: "Titular 0 corto", bajada: "Bajada" }) });
  assert.equal(r.creados[0].estado, "borrador");
  assert.equal(r.creados[0].titular, "Titular 0 corto");
  const sinAcortar = await ejecutarGenerar({ config, raiz: raizTemporal(), ahora, fetchText, client: clientFalso([0]), render, log, acortar: null });
  assert.equal(sinAcortar.creados[0].estado, "error");
  assert.match(sinAcortar.creados[0].error.mensaje, /3 líneas/);
});

test("(M1) los posts nuevos llevan cuenta e id con cuenta, y el historial de URLs se guarda en data/<cuenta>/seen.json", async () => {
  const raiz = raizTemporal();
  const config = cargarConfig(path.join(raiz, "config.json"));
  const r = await ejecutarGenerar({ config, raiz, ahora, fetchText, client: clientFalso([0]), render: renderOkFalso, log });
  assert.equal(r.creados.length, 1);
  assert.equal(r.creados[0].cuenta, "sinlinea");
  assert.match(r.creados[0].id, /^\d{4}-\d{2}-\d{2}-\d{4}-sinlinea-/);
  assert.ok(Object.keys(cargarVistas(path.join(raiz, "data/sinlinea/seen.json")).urls).length > 0);
  assert.equal(fs.existsSync(path.join(raiz, "data/seen.json")), false);
});

test("(M1) generarCuentas procesa cada cuenta con su cupo, su historial y su línea editorial; el cupo de una no afecta a la otra", async () => {
  const raiz = raizTemporal({ cuentas: ["sinlinea", "prueba"] });
  const configuracion = cargarConfiguracion(raiz);
  const sistemas = [];
  const client = { messages: { parse: async (p) => {
    sistemas.push(p.system[0].text);
    return { stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, parsed_output: { descartados: [], seleccion: [
      { indiceCandidato: 0, categoria: "SOCIEDAD", titular: "Titular", bajada: "Bajada", caption: "Caption", hashtags: ["#Panamá"], relevancia: 1, motivo: "m", escena: "Estación de bomberos de Panamá" },
    ] } };
  } } };
  // 12 borradores de hoy para sinlinea → cupo agotado solo para sinlinea
  const { escribirPost } = await import("../src/lib/posts.mjs");
  const base = JSON.parse(fs.readFileSync("tests/fixtures/post-ejemplo.json", "utf8"));
  for (let i = 0; i < 12; i++) {
    escribirPost(path.join(raiz, "posts"), { ...base, id: `${base.id.slice(0, -4)}${String(i).padStart(4, "0")}`, cuenta: "sinlinea", creado: ahora.toISOString(), actualizado: ahora.toISOString(), imagen: null });
  }
  const r = await generarCuentas({ configuracion, raiz, ahora, fetchText, client, render: renderOkFalso, log });
  assert.equal(r.resultados.sinlinea.motivo, "cupo");
  assert.equal(r.resultados.prueba.motivo, "ok");
  assert.equal(r.resultados.prueba.creados.length, 1);
  assert.equal(r.resultados.prueba.creados[0].cuenta, "prueba");
  assert.equal(sistemas.length, 1, "Claude solo se llamó para la cuenta con cupo");
  assert.match(sistemas[0], /cuenta de prueba/i, "usa la línea editorial de la cuenta");
  assert.ok(Object.keys(cargarVistas(path.join(raiz, "data/prueba/seen.json")).urls).length > 0);
  assert.equal(Object.keys(cargarVistas(path.join(raiz, "data/sinlinea/seen.json")).urls).length, 0, "el historial de sinlinea no se toca");
});

test("(M1) un fallo en una cuenta (Claude, fuentes o configuración) no bloquea a las demás", async () => {
  const raiz = raizTemporal({ cuentas: ["sinlinea", "prueba"] });
  const configuracion = cargarConfiguracion(raiz);
  configuracion.errores.push({ cuenta: "rota", mensaje: "cuentas/rota/config.json: marca.nombre es obligatorio" });
  const client = { messages: { parse: async (p) => {
    if (/Sin Línea|Nuestra línea/i.test(p.system[0].text)) throw new Error("Claude no disponible para sinlinea");
    return { stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, parsed_output: { descartados: [], seleccion: [
      { indiceCandidato: 0, categoria: "SOCIEDAD", titular: "Titular", bajada: "Bajada", caption: "Caption", hashtags: ["#Panamá"], relevancia: 1, motivo: "m", escena: "" },
    ] } };
  } } };
  const avisos = [];
  const r = await generarCuentas({ configuracion, raiz, ahora, fetchText, client, render: renderOkFalso, log: { info: () => {}, warn: (m) => avisos.push(m), error: (m) => avisos.push(m) } });
  assert.match(r.resultados.sinlinea.error, /Claude no disponible/);
  assert.equal(r.resultados.prueba.motivo, "ok");
  assert.equal(r.resultados.prueba.creados.length, 1);
  assert.match(r.resultados.rota.error, /marca\.nombre/);
  assert.ok(avisos.some((m) => /sinlinea/.test(m) && /Claude no disponible/.test(m)));
  assert.ok(avisos.some((m) => /rota/.test(m)));
});

test("(M1 fix) ilustraciones.activo=false en una cuenta evita llamar a Gemini solo para esa cuenta", async () => {
  const raiz = raizTemporal({ cuentas: ["sinlinea", "prueba"] });
  const configuracion = cargarConfiguracion(raiz);
  const ilustrador = ilustradorFalso();
  const creadas = [];
  const r = await generarCuentas({ configuracion, raiz, ahora, fetchText, client: clientFalso([0]), render: renderOkFalso, log, guardar: async () => {}, ilustradorDe: (config) => { creadas.push(config.cuenta); return ilustrador; } });
  assert.equal(r.resultados.sinlinea.creados.length, 1);
  assert.equal(r.resultados.prueba.creados.length, 1);
  assert.deepEqual(creadas, ["sinlinea"], "la fábrica no se invoca para la cuenta con ilustraciones apagadas");
  assert.equal(ilustrador.llamadas.length, 1);
  assert.equal(r.resultados.prueba.creados[0].ilustracion?.usar ?? false, false);
});

test("(despliegue) el error de una cuenta en generarCuentas se guarda y se registra sin tokens ni claves", async () => {
  const raiz = raizTemporal({ cuentas: ["sinlinea", "prueba"] });
  const configuracion = cargarConfiguracion(raiz);
  const clave = "sk-ant-api03-" + "k".repeat(40);
  const client = { messages: { parse: async () => { throw new Error(`401 invalid x-api-key ${clave}`); } } };
  const avisos = [];
  const r = await generarCuentas({ configuracion, raiz, ahora, fetchText, client, render: renderOkFalso, log: { info: () => {}, warn: (m) => avisos.push(m), error: (m) => avisos.push(m) } });
  assert.equal(r.resultados.sinlinea.error.includes(clave), false);
  assert.match(r.resultados.sinlinea.error, /\[secreto\]/);
  assert.ok(avisos.every((m) => !m.includes(clave)));
});

test("(M2) generarCuentas omite la cuenta con automatico.generar=false sin llamar a Claude ni tocar su historial", async () => {
  const raiz = raizTemporal({ cuentas: ["sinlinea", "luiseskivelgolcher"] });
  const configuracion = cargarConfiguracion(raiz);
  let llamadas = 0;
  const client = { messages: { parse: async (p) => { llamadas++; return { stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, parsed_output: { descartados: [], seleccion: [
    { indiceCandidato: 0, categoria: "SOCIEDAD", titular: "Titular", bajada: "Bajada", caption: "Caption", hashtags: ["#Panamá"], relevancia: 1, motivo: "m", escena: "" },
  ] } }; } } };
  const r = await generarCuentas({ configuracion, raiz, ahora, fetchText, client, render: renderOkFalso, log });
  assert.equal(r.resultados.sinlinea.creados.length, 1);
  assert.equal(r.resultados.luiseskivelgolcher.motivo, "generar-desactivado");
  assert.deepEqual(r.resultados.luiseskivelgolcher.creados, []);
  assert.equal(llamadas, 1);
  assert.equal(fs.readFileSync(path.join(raiz, "data/luiseskivelgolcher/seen.json"), "utf8"), '{ "urls": {} }\n');
});

// Aprobación automática (automatico.aprobar): cada post que se dibuja bien se programa en la siguiente franja libre.
const ahora10 = new Date("2026-09-07T15:00:00.000Z"); // 10:00 en Panamá: la de 09:30 ya pasó
const renderEn10 = async (post) => ({ ruta: `public/img/${post.id}.jpg`, url: `https://x/img/${post.id}.jpg`, hash: "0".repeat(16), version: 1, renderizada: ahora10.toISOString() });
function configAuto(raiz, automatico = { generar: true, publicar: true, aprobar: true }) {
  const config = cargarConfig(path.join(raiz, "config.json"));
  return { ...config, automatico };
}

test("(autoaprobar) con la aprobación activa, dos posts de la corrida quedan programados en franjas distintas", async () => {
  const raiz = raizTemporal();
  const config = configAuto(raiz);
  const ahora0640 = new Date("2026-09-07T11:40:00.000Z"); // 06:40 en Panamá: cerca están las de 07:00 y 09:30
  const r = await ejecutarGenerar({ config, raiz, ahora: ahora0640, fetchText, client: clientFalso([0, 1]), render: renderEn10, log });
  assert.equal(r.creados.length, 2);
  const posts = leerPosts(path.join(raiz, "posts"));
  assert.ok(posts.every((p) => p.estado === "programado" && p.aprobacion?.modo === "automatico" && p.aprobacion.fecha === ahora0640.toISOString()));
  assert.deepEqual(posts.map((p) => p.programado).sort(), ["2026-09-07T07:00:00-05:00", "2026-09-07T09:30:00-05:00"], "07:00 y 09:30 de Panamá");
});

test("(autoaprobar) las franjas ya programadas de la cuenta cuentan como ocupadas", async () => {
  const raiz = raizTemporal();
  const base = JSON.parse(fs.readFileSync("tests/fixtures/post-ejemplo.json", "utf8"));
  const ya = { ...base, id: `${base.id.slice(0, -4)}0abc`, cuenta: "sinlinea", estado: "programado", programado: "2026-09-07T12:00:00.000Z", fuente: { ...base.fuente, url: "https://www.prensa.com/otra/" }, creado: "2026-09-06T15:00:00.000Z" };
  escribirPost(path.join(raiz, "posts"), ya);
  const r = await ejecutarGenerar({ config: configAuto(raiz), raiz, ahora: new Date("2026-09-07T11:40:00.000Z"), fetchText, client: clientFalso([0, 1]), render: renderEn10, log });
  assert.equal(r.creados.length, 1, "solo queda una franja cercana libre");
  assert.equal(r.creados[0].programado, "2026-09-07T09:30:00-05:00", "la de 07:00 ya está programada");
});

test("(autoaprobar) si el render falla el post queda en error y no se programa", async () => {
  const raiz = raizTemporal();
  const render = async () => { throw new Error("chromium caído"); };
  const r = await ejecutarGenerar({ config: configAuto(raiz), raiz, ahora: ahora10, fetchText, client: clientFalso([0]), render, log });
  assert.equal(r.creados[0].estado, "error");
  assert.equal(r.creados[0].programado, null);
  assert.equal(r.creados[0].aprobacion, undefined);
});

test("(autoaprobar) con aprobar pero sin publicar (o sin aprobar) los posts quedan en borrador", async () => {
  for (const automatico of [{ generar: true, publicar: false, aprobar: true }, { generar: true, publicar: true }, { generar: true, publicar: true, aprobar: true, pausa: true }]) {
    const raiz = raizTemporal();
    const r = await ejecutarGenerar({ config: configAuto(raiz, automatico), raiz, ahora: ahora10, fetchText, client: clientFalso([0, 1]), render: renderEn10, log });
    assert.equal(r.creados.length, 2);
    assert.ok(r.creados.every((p) => p.estado === "borrador" && p.programado === null && p.aprobacion === undefined), JSON.stringify(automatico));
  }
});

test("(autoaprobar) sin ninguna franja libre no se genera nada y se avisa", async () => {
  const raiz = raizTemporal();
  const avisos = [];
  const config = { ...configAuto(raiz), franjas: [] };
  const r = await ejecutarGenerar({ config, raiz, ahora: ahora10, fetchText, client: clientFalso([0]), render: renderEn10, log: { ...log, info: (m) => avisos.push(m) } });
  assert.equal(r.motivo, "sin-franjas-proximas");
  assert.deepEqual(r.creados, []);
  assert.ok(avisos.some((m) => /franja/i.test(m)), avisos.join("\n"));
});

test("(autoaprobar) con la aprobación activa el tope de borradores pendientes no frena la generación", async () => {
  const base = JSON.parse(fs.readFileSync("tests/fixtures/post-ejemplo.json", "utf8"));
  const sembrar = (raiz) => {
    for (let n = 0; n < 10; n++) {
      escribirPost(path.join(raiz, "posts"), { ...base, id: `2026-09-06-0900-viejo-${String(n).padStart(4, "0")}`, cuenta: "sinlinea", estado: "borrador", fuente: { ...base.fuente, url: `https://www.prensa.com/vieja-${n}/` }, creado: new Date(ahora10.getTime() - 3 * 3600000).toISOString() });
    }
  };
  const manual = raizTemporal();
  sembrar(manual);
  const cfgManual = { ...configAuto(manual, { generar: true, publicar: true }), generar: { ...configAuto(manual).generar, maxBorradoresPendientes: 6 } };
  assert.equal((await ejecutarGenerar({ config: cfgManual, raiz: manual, ahora: ahora10, fetchText, client: clientFalso([0]), render: renderEn10, log })).motivo, "pendientes");
  const auto = raizTemporal();
  sembrar(auto);
  const cfgAuto = { ...configAuto(auto), generar: { ...configAuto(auto).generar, maxBorradoresPendientes: 6 } };
  const r = await ejecutarGenerar({ config: cfgAuto, raiz: auto, ahora: ahora10, fetchText, client: clientFalso([0]), render: renderEn10, log });
  assert.equal(r.motivo, "ok");
  assert.equal(r.creados[0].estado, "programado");
});

test("(autoaprobar) generarCuentas: la glosa de la misma corrida se programa en una franja distinta a las de las noticias", async () => {
  const raiz = raizTemporal();
  const ruta = path.join(raiz, "cuentas/sinlinea/config.json");
  const c = JSON.parse(fs.readFileSync(ruta, "utf8"));
  // Tres franjas dentro de la ventana de 3 horas desde las 10:00 (y una fuera).
  fs.writeFileSync(ruta, JSON.stringify({ ...c, franjas: ["11:00", "12:00", "12:30", "17:00"], automatico: { generar: true, publicar: true, aprobar: true }, frases: { ...(c.frases || {}), activo: false }, glosas: { ...(c.glosas || {}), activo: true, porDia: 1 } }, null, 2));
  const configuracion = cargarConfiguracion(raiz);
  const versos = ["Trece ministerios andan", "en camioneta alquilada;", "el pueblo a pie, sin más nada,", "pagando lo que ellos mandan."];
  const r = await generarCuentas({
    configuracion, raiz, ahora: ahora10, fetchText, client: clientFalso([0, 1]), render: renderEn10, renderGlosa: renderEn10, log,
    escribirGlosaDe: () => async () => ({ indice: 0, versos, porQue: "x" }),
  });
  assert.equal(r.resultados.sinlinea.creados.length, 2);
  assert.equal(r.resultados.sinlinea.glosas.creadas.length, 1);
  const posts = leerPosts(path.join(raiz, "posts"));
  const horas = posts.map((p) => p.programado).sort();
  assert.ok(posts.every((p) => p.estado === "programado" && p.aprobacion?.modo === "automatico"));
  assert.deepEqual(horas, ["2026-09-07T11:00:00-05:00", "2026-09-07T12:00:00-05:00", "2026-09-07T12:30:00-05:00"], "11:00, 12:00 y 12:30: ninguna choca");
  assert.equal(posts.find((p) => p.formato === "glosa").programado, "2026-09-07T12:30:00-05:00");
});

// Ventana de generación (src/lib/autoaprobar.mjs): con la aprobación automática, cada corrida crea como mucho una pieza
// (noticia o glosa) por franja libre que empiece en las próximas 3 horas. Franjas de Sin Línea: 07:00 09:30 12:00 14:30
// 17:00 19:30; la corrida cada 3 horas cae a las :20 de Panamá.
const enPanama = (hhmm, dia = "2026-09-07") => new Date(`${dia}T${hhmm}:00-05:00`);
const clienteQueNoSeLlama = { messages: { parse: async () => { throw new Error("no se debía llamar a Claude"); } } };
const versosGlosa = ["Trece ministerios andan", "en camioneta alquilada;", "el pueblo a pie, sin más nada,", "pagando lo que ellos mandan."];

test("(ventana) a las 04:20 de Panamá solo la franja de 07:00 está cerca: como mucho una pieza", async () => {
  const raiz = raizTemporal();
  const r = await ejecutarGenerar({ config: configAuto(raiz), raiz, ahora: enPanama("04:20"), fetchText, client: clientFalso([0, 1]), render: renderEn10, log });
  assert.equal(r.creados.length, 1);
  assert.equal(r.creados[0].programado, "2026-09-07T07:00:00-05:00");
});

test("(ventana) a las 16:20 están cerca la de 17:00 y la de 19:30 (a 3 h 10 min): dos piezas", async () => {
  const raiz = raizTemporal();
  const r = await ejecutarGenerar({ config: configAuto(raiz), raiz, ahora: enPanama("16:20"), fetchText, client: clientFalso([0, 1]), render: renderEn10, log });
  assert.deepEqual(r.creados.map((p) => p.programado), ["2026-09-07T17:00:00-05:00", "2026-09-07T19:30:00-05:00"]);
});

test("(ventana) a las 13:20 solo la de 14:30 (la de 17:00 queda a 3 h 40 min): una pieza", async () => {
  const raiz = raizTemporal();
  const r = await ejecutarGenerar({ config: configAuto(raiz), raiz, ahora: enPanama("13:20"), fetchText, client: clientFalso([0, 1]), render: renderEn10, log });
  assert.deepEqual(r.creados.map((p) => p.programado), ["2026-09-07T14:30:00-05:00"]);
});

test("(ventana) a las 22:20 ninguna franja está cerca: no se llama a Claude, no se marca nada como visto y se avisa", async () => {
  const raiz = raizTemporal();
  const avisos = [];
  const r = await ejecutarGenerar({ config: configAuto(raiz), raiz, ahora: enPanama("22:20"), fetchText, client: clienteQueNoSeLlama, render: renderEn10, log: { ...log, info: (m) => avisos.push(m) } });
  assert.equal(r.motivo, "sin-franjas-proximas");
  assert.deepEqual(r.creados, []);
  assert.deepEqual(leerPosts(path.join(raiz, "posts")), []);
  assert.deepEqual(cargarVistas(path.join(raiz, "data/sinlinea/seen.json")).urls, {}, "las noticias siguen disponibles para la corrida de su hora");
  assert.ok(avisos.some((m) => /franja/i.test(m)), avisos.join("\n"));
});

test("(ventana) una franja ya programada no cuenta: a las 04:20 con la de 07:00 ocupada no se genera", async () => {
  const raiz = raizTemporal();
  const base = JSON.parse(fs.readFileSync("tests/fixtures/post-ejemplo.json", "utf8"));
  escribirPost(path.join(raiz, "posts"), { ...base, id: `${base.id.slice(0, -4)}0abc`, cuenta: "sinlinea", estado: "programado", programado: "2026-09-07T12:00:00.000Z", fuente: { ...base.fuente, url: "https://www.prensa.com/otra/" }, creado: "2026-09-06T15:00:00.000Z" });
  const r = await ejecutarGenerar({ config: configAuto(raiz), raiz, ahora: enPanama("04:20"), fetchText, client: clienteQueNoSeLlama, render: renderEn10, log });
  assert.equal(r.motivo, "sin-franjas-proximas");
});

test("(ventana) generar.ventanaHoras de la cuenta: a las 04:20 con 12 h ve hasta las 16:20 (07:00, 09:30, 12:00, 14:30) y el aviso dice el valor real", async () => {
  const raiz = raizTemporal();
  const config = configAuto(raiz);
  const doce = { ...config, generar: { ...config.generar, ventanaHoras: 12, maxPorCorrida: 6 }, glosas: { ...(config.glosas || {}), activo: false } };
  const r = await ejecutarGenerar({ config: doce, raiz, ahora: enPanama("04:20"), fetchText, client: clientFalso([0, 1, 2, 3, 4]), render: renderEn10, log });
  assert.ok(r.creados.length >= 2, `más de una pieza con 12 h (${r.creados.length})`);
  assert.ok(r.creados.every((p) => Date.parse(p.programado) <= enPanama("16:20").getTime()));
  const avisos = [];
  const una = { ...doce, generar: { ...doce.generar, ventanaHoras: 1 } };
  const nada = await ejecutarGenerar({ config: una, raiz: raizTemporal(), ahora: enPanama("22:20"), fetchText, client: clienteQueNoSeLlama, render: renderEn10, log: { ...log, info: (m) => avisos.push(m) } });
  assert.equal(nada.motivo, "sin-franjas-proximas");
  assert.ok(avisos.some((m) => /próximas 1 h/.test(m)), avisos.join("\n"));
});

test("(ventana) una cuenta sin aprobación automática genera como siempre, a cualquier hora", async () => {
  const raiz = raizTemporal();
  const r = await ejecutarGenerar({ config: configAuto(raiz, { generar: true, publicar: true }), raiz, ahora: enPanama("22:20"), fetchText, client: clientFalso([0, 1]), render: renderEn10, log });
  assert.equal(r.creados.length, 2);
  assert.ok(r.creados.every((p) => p.estado === "borrador"));
});

function raizAutoConGlosas() {
  const raiz = raizTemporal();
  const ruta = path.join(raiz, "cuentas/sinlinea/config.json");
  const c = JSON.parse(fs.readFileSync(ruta, "utf8"));
  fs.writeFileSync(ruta, JSON.stringify({ ...c, automatico: { generar: true, publicar: true, aprobar: true }, frases: { ...(c.frases || {}), activo: false }, glosas: { ...(c.glosas || {}), activo: true, porDia: 2 } }, null, 2));
  return raiz;
}

test("(ventana) la glosa solo se escribe si queda una franja cercana libre tras las noticias de la corrida", async () => {
  // 06:40: cerca están las de 07:00 y 09:30. Dos noticias las ocupan: no hay glosa (ni llamada para escribirla).
  const llena = raizAutoConGlosas();
  let pedida = false;
  const r1 = await generarCuentas({
    configuracion: cargarConfiguracion(llena), raiz: llena, ahora: enPanama("06:40"), fetchText, client: clientFalso([0, 1]), render: renderEn10, renderGlosa: renderEn10, log,
    escribirGlosaDe: () => async () => { pedida = true; return { indice: 0, versos: versosGlosa, porQue: "x" }; },
  });
  assert.equal(r1.resultados.sinlinea.creados.length, 2);
  assert.equal(r1.resultados.sinlinea.glosas.motivo, "sin-franjas-proximas");
  assert.equal(pedida, false);
  // Una sola noticia: la glosa toma la franja que queda (09:30).
  const libre = raizAutoConGlosas();
  const r2 = await generarCuentas({
    configuracion: cargarConfiguracion(libre), raiz: libre, ahora: enPanama("06:40"), fetchText, client: clientFalso([0]), render: renderEn10, renderGlosa: renderEn10, log,
    escribirGlosaDe: () => async () => ({ indice: 0, versos: versosGlosa, porQue: "x" }),
  });
  assert.equal(r2.resultados.sinlinea.creados[0].programado, "2026-09-07T07:00:00-05:00");
  assert.equal(r2.resultados.sinlinea.glosas.creadas[0].programado, "2026-09-07T09:30:00-05:00");
});

// Franjas de la glosa (glosas.franjas = 12:00 y 19:30 en Sin Línea): con la aprobación automática, las noticias usan las
// demás franjas y la glosa solo esas, tanto para el cupo de la corrida como para la hora que recibe.
function raizReservada(franjasGlosa = ["12:00", "19:30"]) {
  const raiz = raizTemporal();
  const ruta = path.join(raiz, "cuentas/sinlinea/config.json");
  const c = JSON.parse(fs.readFileSync(ruta, "utf8"));
  const glosas = { ...(c.glosas || {}), activo: true, porDia: 2 };
  if (franjasGlosa) glosas.franjas = franjasGlosa; else delete glosas.franjas;
  fs.writeFileSync(ruta, JSON.stringify({ ...c, automatico: { generar: true, publicar: true, aprobar: true }, frases: { ...(c.frases || {}), activo: false }, glosas }, null, 2));
  return raiz;
}
// Cada lectura del feed trae dos notas nuevas, como en un día real.
function feedDelDia() {
  let n = 0;
  return async (url) => {
    if (url.includes("prensa.com/arc")) {
      n++;
      const item = (s) => `<item><title>Nota ${n}${s} del día en Panamá</title><link>https://www.prensa.com/dia/nota-${n}${s}/</link><pubDate>Mon, 07 Sep 2026 09:00:00 GMT</pubDate><description>Texto de la nota ${n}${s} con datos de la noticia.</description></item>`;
      return `<?xml version="1.0"?><rss version="2.0"><channel><title>La Prensa</title>${item("a")}${item("b")}</channel></rss>`;
    }
    if (url === "https://www.laestrella.com.pa/") return "<html></html>";
    return articulo;
  };
}
async function corrida(raiz, hhmm, { fetch = fetchText, client = clientFalso([0, 1]), escribir = async () => ({ indice: 0, versos: versosGlosa, porQue: "x" }) } = {}) {
  return (await generarCuentas({
    configuracion: cargarConfiguracion(raiz), raiz, ahora: enPanama(hhmm), fetchText: fetch, client, render: renderEn10, renderGlosa: renderEn10, log,
    escribirGlosaDe: () => escribir,
  })).resultados.sinlinea;
}

test("(glosas.franjas) 04:20: la noticia va a las 07:00 y no hay franja de glosa cerca", async () => {
  const raiz = raizReservada();
  let pedida = false;
  const r = await corrida(raiz, "04:20", { escribir: async () => { pedida = true; return null; } });
  assert.deepEqual(r.creados.map((p) => p.programado), ["2026-09-07T07:00:00-05:00"]);
  assert.equal(r.glosas.motivo, "sin-franjas-proximas");
  assert.equal(pedida, false);
});

test("(glosas.franjas) 10:20: la de 12:00 es de la glosa: ninguna noticia (sin llamar a Claude) y la glosa a las 12:00", async () => {
  const raiz = raizReservada();
  const base = JSON.parse(fs.readFileSync("tests/fixtures/post-ejemplo.json", "utf8"));
  escribirPost(path.join(raiz, "posts"), { ...base, id: `${base.id.slice(0, -4)}0d01`, cuenta: "sinlinea", estado: "publicado", programado: "2026-09-07T12:00:00.000Z", publicacion: { idMedia: "1", permalink: "https://i.test/1", fecha: "2026-09-07T12:00:00.000Z" }, fuente: { ...base.fuente, url: "https://www.prensa.com/vieja/" }, creado: "2026-09-07T09:20:00.000Z" });
  const r = await corrida(raiz, "10:20", { client: clienteQueNoSeLlama });
  assert.equal(r.motivo, "sin-franjas-proximas");
  assert.equal(r.glosas.creadas[0].programado, "2026-09-07T12:00:00-05:00");
});

test("(glosas.franjas) 13:20: la noticia a las 14:30; 16:20: noticia a las 17:00 y glosa a las 19:30; 19:20: nada", async () => {
  const raiz = raizReservada();
  const feed = feedDelDia();
  const a = await corrida(raiz, "13:20", { fetch: feed });
  assert.deepEqual(a.creados.map((p) => p.programado), ["2026-09-07T14:30:00-05:00"]);
  const b = await corrida(raiz, "16:20", { fetch: feed });
  assert.deepEqual(b.creados.map((p) => p.programado), ["2026-09-07T17:00:00-05:00"]);
  assert.equal(b.glosas.creadas[0].programado, "2026-09-07T19:30:00-05:00");
  const c = await corrida(raiz, "19:20", { fetch: feed, client: clienteQueNoSeLlama, escribir: async () => { throw new Error("no se debía escribir glosa"); } });
  assert.equal(c.motivo, "sin-franjas-proximas");
  assert.equal(c.glosas.motivo, "sin-franjas-proximas");
});

test("(glosas.franjas) un día entero de corridas cada 3 horas: 4 noticias y 2 glosas, sin choques de franja", async () => {
  const raiz = raizReservada();
  const feed = feedDelDia();
  for (const h of ["01:20", "04:20", "07:20", "10:20", "13:20", "16:20", "19:20", "22:20"]) await corrida(raiz, h, { fetch: feed });
  const posts = leerPosts(path.join(raiz, "posts"));
  assert.ok(posts.every((p) => p.estado === "programado" && p.aprobacion?.modo === "automatico"), posts.map((p) => `${p.id} ${p.estado}`).join("\n"));
  const horas = (f) => posts.filter(f).map((p) => p.programado).sort();
  assert.deepEqual(horas((p) => p.formato !== "glosa"), ["2026-09-07T07:00:00-05:00", "2026-09-07T09:30:00-05:00", "2026-09-07T14:30:00-05:00", "2026-09-07T17:00:00-05:00"]);
  assert.deepEqual(horas((p) => p.formato === "glosa"), ["2026-09-07T12:00:00-05:00", "2026-09-07T19:30:00-05:00"]);
  assert.equal(new Set(posts.map((p) => Date.parse(p.programado))).size, 6);
});

test("(glosas.franjas) sin glosas.franjas nada cambia: a las 16:20 las noticias toman 17:00 y 19:30 y no queda franja para la glosa", async () => {
  const raiz = raizReservada(null);
  const r = await corrida(raiz, "16:20");
  assert.deepEqual(r.creados.map((p) => p.programado), ["2026-09-07T17:00:00-05:00", "2026-09-07T19:30:00-05:00"]);
  assert.equal(r.glosas.motivo, "sin-franjas-proximas");
});
