// GENERAR de glosas por cuenta: cupo propio, noticias recientes de la propia cuenta como materia (nunca de otra
// cuenta, nunca descartadas, nunca glosadas dos veces), escritura con Claude simulado, comprobación de métrica y rima
// con un reintento, render con la plantilla de La Garza, y encadenado en generarCuentas. Todo sale como borrador.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ejecutarGenerarGlosas, generarCuentas } from "../src/generar.mjs";
import { cargarConfiguracion } from "../src/lib/config.mjs";
import { leerPosts, escribirPost } from "../src/lib/posts.mjs";
import { escribirGlosa, construirSystemGlosa } from "../src/lib/redactor.mjs";
import { raizConCuentas } from "./ayuda/cuentas.mjs";

const ahora = new Date("2026-09-25T16:00:00.000Z");
const log = { info: () => {}, warn: () => {}, error: () => {} };
const base = JSON.parse(fs.readFileSync("tests/fixtures/post-ejemplo.json", "utf8"));
const versos = ["Trece ministerios andan", "en camioneta alquilada;", "el pueblo a pie, sin más nada,", "pagando lo que ellos mandan."];
const renderGlosa = async (post) => ({ ruta: `public/img/${post.id}.jpg`, url: `https://prueba.github.io/sinlinea/img/${post.id}.jpg`, hash: "0".repeat(16), version: 1, renderizada: ahora.toISOString() });

function noticia(n, extra = {}) {
  return { ...base, id: `${base.id.slice(0, -4)}${String(n).padStart(4, "0")}`, cuenta: "prueba", estado: "borrador", titular: `Noticia número ${n} de la cuenta`, categoria: "POLÍTICA",
    fuente: { medio: "La Prensa", url: `https://www.prensa.com/nota-${n}/`, titulo: `Nota ${n}`, publicado: ahora.toISOString() },
    creado: new Date(ahora.getTime() - 3600000).toISOString(), actualizado: new Date(ahora.getTime() - 3600000).toISOString(), imagen: null, programado: null, ...extra };
}
function escritorDe(respuestas) {
  const llamadas = [];
  let i = 0;
  return { llamadas, escribir: async (args) => { llamadas.push(args); return respuestas[Math.min(i++, respuestas.length - 1)]; } };
}
function raizTemporal(glosas, posts = [noticia(1)]) {
  const raiz = raizConCuentas({ cuentas: ["sinlinea", "prueba"], global: { pages: { baseUrl: "https://prueba.github.io/sinlinea" } }, prefijo: "glosas-generar-" });
  const ruta = path.join(raiz, "cuentas/prueba/config.json");
  const c = JSON.parse(fs.readFileSync(ruta, "utf8"));
  fs.writeFileSync(ruta, JSON.stringify({ ...c, idioma: "es-PA", zonaHoraria: "America/Panama", automatico: { generar: true, publicar: false }, glosas }, null, 2));
  for (const x of ["sinlinea", "prueba"]) fs.writeFileSync(path.join(raiz, "data", x, "seen.json"), '{ "urls": {} }\n');
  // La cuenta principal copiada del repositorio puede traer sus propias glosas activas: aquí se prueba solo "prueba".
  const rutaSl = path.join(raiz, "cuentas/sinlinea/config.json");
  const sl = JSON.parse(fs.readFileSync(rutaSl, "utf8"));
  delete sl.glosas;
  fs.writeFileSync(rutaSl, JSON.stringify(sl, null, 2));
  for (const p of posts) escribirPost(path.join(raiz, "posts"), p);
  const config = cargarConfiguracion(raiz).cuentas.find((x) => x.cuenta === "prueba");
  return { raiz, config, dir: path.join(raiz, "posts") };
}

test("(glosas) apagadas por defecto; con la generación automática apagada tampoco se escriben", async () => {
  const a = raizTemporal(undefined);
  const r1 = await ejecutarGenerarGlosas({ config: a.config, raiz: a.raiz, ahora, escribirGlosa: async () => null, renderGlosa, log });
  assert.equal(r1.motivo, "glosas-desactivadas");
  const b = raizTemporal({ activo: true });
  const r2 = await ejecutarGenerarGlosas({ config: { ...b.config, automatico: { generar: false, publicar: false } }, raiz: b.raiz, ahora, escribirGlosa: async () => null, renderGlosa, log });
  assert.equal(r2.motivo, "generar-desactivado");
});

test("(glosas) escribe una glosa sobre una noticia reciente de la cuenta, la dibuja y la deja en borrador", async () => {
  const { raiz, config, dir } = raizTemporal({ activo: true, hashtags: ["#Glosa"], personaje: { nombre: "La Garza María", cargo: "Comentarista del Palacio" } });
  const escritor = escritorDe([{ indice: 0, versos, porQue: "el contraste camioneta / a pie" }]);
  const r = await ejecutarGenerarGlosas({ config, raiz, ahora, escribirGlosa: escritor.escribir, renderGlosa, log });
  assert.equal(r.motivo, "ok");
  assert.equal(r.creadas.length, 1);
  const g = leerPosts(dir).find((p) => p.formato === "glosa");
  assert.deepEqual(g.glosa.versos, versos);
  assert.equal(g.glosa.sobre.id, noticia(1).id);
  assert.equal(g.estado, "borrador");
  assert.equal(g.programado, null);
  assert.ok(g.imagen?.url);
  assert.ok(g.caption.includes("#Glosa"));
  const [args] = escritor.llamadas;
  assert.equal(args.noticias.length, 1);
  assert.equal(args.noticias[0].titular, "Noticia número 1 de la cuenta");
  assert.equal(args.noticias[0].medio, "La Prensa");
  assert.equal(args.personaje.nombre, "La Garza María");
  assert.ok(args.editorialMd.length > 0, "la línea editorial de la cuenta viaja con la petición");
});

test("(glosas) solo se ofrecen noticias de la propia cuenta, recientes, no descartadas y sin glosa previa", async () => {
  const vieja = noticia(2, { creado: new Date(ahora.getTime() - 72 * 3600000).toISOString() });
  const descartada = noticia(3, { estado: "descartado" });
  const ajena = noticia(4, { cuenta: "sinlinea" });
  const publicada = noticia(5, { estado: "publicado", publicacion: { idMedia: "1", permalink: "https://www.instagram.com/p/x/", fecha: ahora.toISOString() } });
  const { raiz, config } = raizTemporal({ activo: true, horasVentana: 48 }, [noticia(1), vieja, descartada, ajena, publicada]);
  const escritor = escritorDe([{ indice: 0, versos, porQue: "x" }]);
  await ejecutarGenerarGlosas({ config, raiz, ahora, escribirGlosa: escritor.escribir, renderGlosa, log });
  assert.deepEqual(escritor.llamadas[0].noticias.map((n) => n.titular).sort(), ["Noticia número 1 de la cuenta", "Noticia número 5 de la cuenta"]);

  // La noticia 1 ya tiene glosa: en la siguiente corrida (otro día) no se vuelve a ofrecer.
  const manana = new Date(ahora.getTime() + 24 * 3600000);
  const segundo = escritorDe([{ indice: 0, versos, porQue: "x" }]);
  await ejecutarGenerarGlosas({ config, raiz, ahora: manana, escribirGlosa: segundo.escribir, renderGlosa, log });
  assert.deepEqual(segundo.llamadas[0].noticias.map((n) => n.titular), ["Noticia número 5 de la cuenta"]);
});

test("(glosas) sin noticias recientes no se llama a Claude; con el cupo del día gastado tampoco", async () => {
  const sinNoticias = raizTemporal({ activo: true }, []);
  let pedido = false;
  const r = await ejecutarGenerarGlosas({ config: sinNoticias.config, raiz: sinNoticias.raiz, ahora, escribirGlosa: async () => { pedido = true; return null; }, renderGlosa, log });
  assert.equal(r.motivo, "sin-noticias");
  assert.equal(pedido, false);

  const { raiz, config } = raizTemporal({ activo: true, porDia: 1 }, [noticia(1), noticia(2)]);
  await ejecutarGenerarGlosas({ config, raiz, ahora, escribirGlosa: escritorDe([{ indice: 0, versos, porQue: "x" }]).escribir, renderGlosa, log });
  const r2 = await ejecutarGenerarGlosas({ config, raiz, ahora, escribirGlosa: async () => { pedido = true; return null; }, renderGlosa, log });
  assert.equal(r2.motivo, "cupo-glosas");
  assert.equal(pedido, false, "con el cupo agotado no se gasta una llamada a Claude");
});

test("(glosas) una cuarteta coja se devuelve a Claude con sus errores una vez; si sigue coja, se descarta con aviso", async () => {
  const coja = ["Trece ministerios andan hoy", ...versos.slice(1)];
  const { raiz, config, dir } = raizTemporal({ activo: true });
  const escritor = escritorDe([{ indice: 0, versos: coja, porQue: "x" }, { indice: 0, versos, porQue: "x" }]);
  const notas = [];
  const r = await ejecutarGenerarGlosas({ config, raiz, ahora, escribirGlosa: escritor.escribir, renderGlosa, log: { ...log, info: (m) => notas.push(m) } });
  assert.equal(r.motivo, "ok");
  assert.ok(notas.some((m) => /se pide corregir/.test(m) && m.includes(coja.join(" / "))), "el registro muestra los versos rechazados para poder revisarlos");
  assert.equal(escritor.llamadas.length, 2);
  assert.match(escritor.llamadas[1].errores[0], /verso 1 tiene 10 sílabas/);
  assert.deepEqual(escritor.llamadas[1].versosAnteriores, coja);

  const otra = raizTemporal({ activo: true });
  const avisos = [];
  const terco = escritorDe([{ indice: 0, versos: coja, porQue: "x" }]);
  const r2 = await ejecutarGenerarGlosas({ config: otra.config, raiz: otra.raiz, ahora, escribirGlosa: terco.escribir, renderGlosa, log: { ...log, warn: (m) => avisos.push(m) } });
  assert.equal(r2.motivo, "glosa-invalida");
  assert.equal(terco.llamadas.length, 2);
  assert.equal(leerPosts(otra.dir).some((p) => p.formato === "glosa"), false);
  assert.ok(avisos.some((m) => /sílabas/.test(m)));
  assert.equal(leerPosts(dir).filter((p) => p.formato === "glosa").length, 1);
});

test("(glosas) si Claude no ve ninguna noticia apta para el humor, no se escribe nada", async () => {
  const { raiz, config, dir } = raizTemporal({ activo: true });
  const r = await ejecutarGenerarGlosas({ config, raiz, ahora, escribirGlosa: async () => null, renderGlosa, log });
  assert.equal(r.motivo, "sin-glosa");
  assert.equal(leerPosts(dir).some((p) => p.formato === "glosa"), false);
});

test("(glosas) generarCuentas encadena las glosas tras las noticias solo en las cuentas que las tienen activas", async () => {
  const { raiz } = raizTemporal({ activo: true });
  const configuracion = cargarConfiguracion(raiz);
  const cuentas = [];
  const client = { messages: { parse: async () => ({ stop_reason: "end_turn", usage: {}, parsed_output: { descartados: [], seleccion: [] } }) } };
  const r = await generarCuentas({
    configuracion, raiz, ahora, fetchText: async () => "<rss><channel></channel></rss>", client, render: renderGlosa, renderGlosa, log,
    escribirGlosaDe: (config) => async () => { cuentas.push(config.cuenta); return { indice: 0, versos, porQue: "x" }; },
  });
  assert.deepEqual(cuentas, ["prueba"]);
  assert.equal(r.resultados.prueba.glosas.creadas.length, 1);
  assert.equal(r.resultados.sinlinea.glosas, undefined);
});

test("(glosas) escribirGlosa: el personaje, las reglas de la cuarteta y las noticias van a Claude; con errores se pide corregir", async () => {
  const config = { claude: { modelo: "claude-x", esfuerzo: "medium" }, idioma: "es-PA", marca: { nombre: "Sin Línea" } };
  const personaje = { nombre: "La Garza María", cargo: "Comentarista del Palacio" };
  const noticias = [{ titular: "Ministerios gastan $1.5 millones en alquiler de camionetas", bajada: "Más de 120 vehículos.", caption: "Texto.", categoria: "POLÍTICA", medio: "La Prensa" }];
  const peticiones = [];
  const client = { messages: { parse: async (req) => { peticiones.push(req); return { stop_reason: "end_turn", parsed_output: { indice: 0, versos, porQue: "contraste" } }; } } };
  const r = await escribirGlosa({ client, config, editorialMd: "Línea editorial.", noticias, personaje });
  assert.deepEqual(r, { indice: 0, versos, porQue: "contraste" });
  const system = construirSystemGlosa("Línea editorial.", { idioma: "es-PA", personaje });
  assert.match(system, /La Garza María/);
  assert.match(system, /ocho sílabas/i);
  assert.match(system, /rima/i);
  assert.match(system, /muert/i, "los temas vetados van en las reglas");
  assert.match(system, /sección de humor/i, "la línea editorial de noticias no manda callar a La Garza");
  assert.match(system, /SOLO si todas/, "callar es la excepción, no la salida cómoda");
  assert.match(peticiones[0].messages[0].content, /Ministerios gastan/);
  assert.ok(peticiones[0].max_tokens >= 8000, "contar sílabas y rimar lleva pensamiento largo: el presupuesto de tokens no puede ser el de un caption");
  const cortado = { messages: { parse: async () => ({ stop_reason: "max_tokens", parsed_output: null }) } };
  await assert.rejects(escribirGlosa({ client: cortado, config, editorialMd: "x", noticias, personaje }), /sin espacio/, "si Claude se corta por tokens, es un error visible, no un 'no vio noticia apta'");
  await escribirGlosa({ client, config, editorialMd: "Línea editorial.", noticias, personaje, errores: ["el verso 1 tiene 10 sílabas y la glosa pide 8"], versosAnteriores: ["Trece ministerios andan hoy", ...versos.slice(1)] });
  assert.match(peticiones[1].messages[0].content, /10 sílabas/);
  assert.match(peticiones[1].messages[0].content, /Trece ministerios andan hoy/);
  const ninguna = { messages: { parse: async () => ({ stop_reason: "end_turn", parsed_output: { indice: null, versos: [], porQue: "solo hay tragedias" } }) } };
  const registro = [];
  assert.equal(await escribirGlosa({ client: ninguna, config, editorialMd: "x", noticias, personaje, log: { info: (m) => registro.push(m) } }), null);
  assert.ok(registro.some((m) => /solo hay tragedias/.test(m)), "cuando calla, el motivo queda en el registro de la corrida");
});

test("(glosas) a petición (sobreId): esa noticia y solo esa, aunque sea vieja, ya tenga glosa o el cupo esté agotado; un id desconocido no escribe nada", async () => {
  const vieja = noticia(2, { creado: new Date(ahora.getTime() - 72 * 3600000).toISOString(), estado: "publicado", publicacion: { idMedia: "1", permalink: "https://www.instagram.com/p/x/", fecha: ahora.toISOString() } });
  const { raiz, config, dir } = raizTemporal({ activo: true, porDia: 1 }, [noticia(1), vieja]);
  // Gasta el cupo del día con una glosa normal sobre la noticia 1.
  await ejecutarGenerarGlosas({ config, raiz, ahora, escribirGlosa: escritorDe([{ indice: 0, versos, porQue: "x" }]).escribir, renderGlosa, log });
  const escritor = escritorDe([{ indice: 0, versos, porQue: "x" }]);
  const r = await ejecutarGenerarGlosas({ config, raiz, ahora, escribirGlosa: escritor.escribir, renderGlosa, log, sobreId: vieja.id });
  assert.equal(r.motivo, "ok");
  assert.deepEqual(escritor.llamadas[0].noticias.map((n) => n.titular), ["Noticia número 2 de la cuenta"], "solo la noticia pedida, aunque tenga tres días");
  assert.equal(leerPosts(dir).filter((p) => p.formato === "glosa").length, 2, "la petición no cuenta el cupo");
  const otraVez = await ejecutarGenerarGlosas({ config, raiz, ahora, escribirGlosa: escritorDe([{ indice: 0, versos, porQue: "x" }]).escribir, renderGlosa, log, sobreId: vieja.id });
  assert.equal(otraVez.motivo, "ok", "pedida otra vez, se escribe otra vez");
  const avisos = [];
  let pedido = false;
  const nada = await ejecutarGenerarGlosas({ config, raiz, ahora, escribirGlosa: async () => { pedido = true; return null; }, renderGlosa, log: { ...log, warn: (m) => avisos.push(m) }, sobreId: base.id.slice(0, -4) + "ffff" });
  assert.equal(nada.motivo, "noticia-no-encontrada");
  assert.equal(pedido, false);
  assert.ok(avisos.some((m) => /no hay una noticia/.test(m)));
});

test("(glosas) generarCuentas con glosaSobre solo escribe esa glosa: sin noticias nuevas ni frases, aunque la generación automática esté apagada", async () => {
  const { raiz } = raizTemporal({ activo: true });
  const rutaPr = path.join(raiz, "cuentas/prueba/config.json");
  fs.writeFileSync(rutaPr, JSON.stringify({ ...JSON.parse(fs.readFileSync(rutaPr, "utf8")), automatico: { generar: false, publicar: false } }, null, 2));
  const configuracion = cargarConfiguracion(raiz);
  let claudeNoticias = 0;
  const client = { messages: { parse: async () => { claudeNoticias++; return { stop_reason: "end_turn", usage: {}, parsed_output: { descartados: [], seleccion: [] } }; } } };
  const r = await generarCuentas({
    configuracion, raiz, ahora, fetchText: async () => "<rss><channel></channel></rss>", client, render: renderGlosa, renderGlosa, log,
    soloCuenta: "prueba", glosaSobre: noticia(1).id,
    escribirGlosaDe: () => async () => ({ indice: 0, versos, porQue: "x" }),
  });
  assert.equal(claudeNoticias, 0, "no se redactan noticias");
  assert.equal(r.resultados.prueba.motivo, "solo-glosa");
  assert.equal(r.resultados.prueba.glosas.creadas.length, 1);
  assert.equal(r.resultados.sinlinea, undefined);
  await assert.rejects(() => generarCuentas({ configuracion, raiz, ahora, fetchText: async () => "", client, render: renderGlosa, renderGlosa, log, glosaSobre: noticia(1).id, escribirGlosaDe: () => async () => null }), /--cuenta/);
});

test("(glosas) la glosa hereda la foto de la noticia que comenta", async () => {
  const foto = { ruta: "fotos/n.jpg", origen: "https://a/f.jpg", medio: "La Prensa" };
  const { raiz, config } = raizTemporal({ activo: true, porDia: 1 }, [noticia(1, { foto })]);
  const e = escritorDe([{ versos, indice: 0 }]);
  const r = await ejecutarGenerarGlosas({ config, raiz, ahora, escribirGlosa: e.escribir, renderGlosa, log });
  assert.deepEqual(r.creadas[0].foto, foto);
  const sin = raizTemporal({ activo: true, porDia: 1 }, [noticia(2)]);
  const r2 = await ejecutarGenerarGlosas({ config: sin.config, raiz: sin.raiz, ahora, escribirGlosa: escritorDe([{ versos, indice: 0 }]).escribir, renderGlosa, log });
  assert.equal(r2.creadas[0].foto, null);
});

test("(glosas) con la aprobación automática la glosa se programa en una franja libre: ni la de una noticia ya programada ni las ocupadas en la misma corrida", async () => {
  const programada = noticia(1, { estado: "programado", programado: "2026-09-25T17:00:00.000Z" }); // 12:00 Panamá
  const { raiz, config, dir } = raizTemporal({ activo: true, porDia: 1 }, [programada]);
  // A las 11:00 de Panamá, dentro de la ventana de 3 horas: 12:00, 13:00 y 13:30 (14:30 queda fuera).
  const auto = { ...config, franjas: ["07:00", "12:00", "13:00", "13:30", "14:30"], automatico: { generar: true, publicar: true, aprobar: true } };
  const r = await ejecutarGenerarGlosas({ config: auto, raiz, ahora, escribirGlosa: escritorDe([{ indice: 0, versos, porQue: "x" }]).escribir, renderGlosa, log, ocupadas: ["2026-09-25T18:00:00.000Z"] });
  const g = leerPosts(dir).find((p) => p.formato === "glosa");
  assert.equal(r.creadas[0].estado, "programado");
  assert.equal(g.estado, "programado");
  assert.equal(g.programado, "2026-09-25T13:30:00-05:00", "13:30 de Panamá: 12:00 la tiene la noticia y 13:00 otra pieza de la corrida");
  assert.deepEqual(g.aprobacion, { modo: "automatico", fecha: ahora.toISOString() });
});

test("(glosas) sin la aprobación automática (cuenta con aprobar pero sin publicar) la glosa queda en borrador", async () => {
  const { raiz, config } = raizTemporal({ activo: true, porDia: 1 });
  const r = await ejecutarGenerarGlosas({ config: { ...config, automatico: { generar: true, publicar: false, aprobar: true } }, raiz, ahora, escribirGlosa: escritorDe([{ indice: 0, versos, porQue: "x" }]).escribir, renderGlosa, log });
  assert.equal(r.creadas[0].estado, "borrador");
  assert.equal(r.creadas[0].programado, null);
});

test("(glosas) si la glosa lleva la foto de la noticia, su caption lleva el crédito «Foto: <medio>»", async () => {
  const foto = { ruta: "fotos/n.jpg", origen: "https://a/f.jpg", medio: "EFE" };
  const { raiz, config } = raizTemporal({ activo: true, porDia: 1, hashtags: ["#Glosa"] }, [noticia(1, { foto })]);
  const r = await ejecutarGenerarGlosas({ config, raiz, ahora, escribirGlosa: escritorDe([{ indice: 0, versos, porQue: "x" }]).escribir, renderGlosa, log });
  const caption = r.creadas[0].caption;
  assert.ok(caption.includes("Foto: EFE"), caption);
  assert.ok(caption.indexOf("Foto: EFE") < caption.indexOf("#Glosa"), "el crédito va antes de los hashtags");
  const sin = raizTemporal({ activo: true, porDia: 1 }, [noticia(2)]);
  const r2 = await ejecutarGenerarGlosas({ config: sin.config, raiz: sin.raiz, ahora, escribirGlosa: escritorDe([{ indice: 0, versos, porQue: "x" }]).escribir, renderGlosa, log });
  assert.ok(!r2.creadas[0].caption.includes("Foto:"));
});

test("(glosas) con la aprobación automática y ninguna franja libre en las próximas 3 horas, no se llama a Claude", async () => {
  const { raiz, config } = raizTemporal({ activo: true, porDia: 1 });
  const auto = { ...config, franjas: ["07:00", "12:00", "17:00"], automatico: { generar: true, publicar: true, aprobar: true } };
  const escritor = escritorDe([{ indice: 0, versos, porQue: "x" }]);
  // 11:00 de Panamá: la de 12:00 la ocupó una noticia de la misma corrida y la de 17:00 queda a 6 horas.
  const r = await ejecutarGenerarGlosas({ config: auto, raiz, ahora, escribirGlosa: escritor.escribir, renderGlosa, log, ocupadas: ["2026-09-25T17:00:00.000Z"] });
  assert.equal(r.motivo, "sin-franjas-proximas");
  assert.equal(escritor.llamadas.length, 0);
  // Sin la aprobación automática, la misma hora no importa: la glosa sale en borrador.
  const manual = await ejecutarGenerarGlosas({ config: { ...auto, automatico: { generar: true, publicar: false, aprobar: true } }, raiz, ahora, escribirGlosa: escritor.escribir, renderGlosa, log, ocupadas: ["2026-09-25T17:00:00.000Z"] });
  assert.equal(manual.creadas[0].estado, "borrador");
});
