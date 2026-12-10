import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ejecutarRegenerar, regenerarCuentas } from "../src/regenerar.mjs";
import { cargarConfiguracion } from "../src/lib/config.mjs";
import { raizConCuentas } from "./ayuda/cuentas.mjs";
import { cargarConfig } from "../src/lib/config.mjs";
import { leerPosts, escribirPost, urlImagen } from "../src/lib/posts.mjs";
import { hashImagen, marcarError, aprobar, hashTexto } from "../src/lib/estados.mjs";
import { estiloGlosa, urlPersonaje, huellaPersonaje } from "../src/lib/render.mjs";

// Estas pruebas ejercitan los diseños clásicos: la glosa de Sin Línea (diseno «escrita») tiene sus propias pruebas.
const cfgReal = cargarConfig("config.json");
const cfg = { ...cfgReal, glosas: { ...cfgReal.glosas, diseno: "garza" } };
const base = JSON.parse(fs.readFileSync("tests/fixtures/post-ejemplo.json", "utf8"));
const ahora = new Date("2026-09-07T21:00:00Z");
const imagenDe = (p, version = 1) => ({ ruta: `public/img/${p.id}.jpg`, url: urlImagen(cfg.pages.baseUrl, p.id), hash: hashImagen(p, version), version, renderizada: ahora.toISOString() });
const log = { info: () => {}, warn: () => {} };

function dirCon(posts) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "regen-"));
  for (const p of posts) escribirPost(path.join(raiz, "posts"), p);
  return raiz;
}

test("re-renderiza solo los desactualizados, los sin imagen y los errores de render", async () => {
  const alDia = { ...base, id: base.id.slice(0, -4) + "0001", imagen: imagenDe({ ...base, id: base.id.slice(0, -4) + "0001" }) };
  const editado = { ...base, id: base.id.slice(0, -4) + "0002", titular: "Cambiado", imagen: imagenDe(base) };
  const sinImagen = { ...base, id: base.id.slice(0, -4) + "0003", imagen: null };
  const errRender = marcarError({ ...base, id: base.id.slice(0, -4) + "0004", imagen: imagenDe(base) }, { paso: "render", mensaje: "x" }, ahora.toISOString());
  const publicado = { ...base, id: base.id.slice(0, -4) + "0005", estado: "publicado", titular: "Otro", imagen: imagenDe(base), publicacion: { idMedia: "1", permalink: "u", fecha: ahora.toISOString() } };
  const raiz = dirCon([alDia, editado, sinImagen, errRender, publicado]);
  const renderizados = [];
  const render = async (p) => { renderizados.push(p.id); return imagenDe(p); };
  const r = await ejecutarRegenerar({ config: cfg, raiz, ahora, render, log, version: 1 });
  assert.deepEqual(r.renderizados.sort(), [editado.id, sinImagen.id, errRender.id].sort());
  assert.deepEqual(r.fallidos, []);
  const posts = Object.fromEntries(leerPosts(path.join(raiz, "posts")).map((p) => [p.id, p]));
  assert.equal(posts[errRender.id].estado, "borrador");
  assert.equal(posts[editado.id].imagen.hash, hashImagen(editado, 1));
});

test("una versión nueva de plantilla re-renderiza todos los activos", async () => {
  const p = { ...base, imagen: imagenDe(base, 1) };
  const raiz = dirCon([p]);
  const r = await ejecutarRegenerar({ config: cfg, raiz, ahora, render: async (x) => imagenDe(x, 2), log, version: 2 });
  assert.deepEqual(r.renderizados, [p.id]);
  assert.equal(leerPosts(path.join(raiz, "posts"))[0].imagen.version, 2);
});

test("si el render falla, el post programado queda en error y conserva su hora", async () => {
  const prog = aprobar({ ...base, imagen: null }, "2026-09-07T17:00:00-05:00", ahora.toISOString());
  const raiz = dirCon([prog]);
  const r = await ejecutarRegenerar({ config: cfg, raiz, ahora, render: async () => { throw new Error("falló"); }, log, version: 1 });
  assert.deepEqual(r.fallidos, [prog.id]);
  const p = leerPosts(path.join(raiz, "posts"))[0];
  assert.equal(p.estado, "error");
  assert.equal(p.programado, "2026-09-07T17:00:00-05:00");
});

test("una imagen con URL de otro baseUrl se vuelve a renderizar", async () => {
  const p = { ...base, imagen: { ...imagenDe(base), url: "https://CAMBIAR.github.io/sinlinea/img/x.jpg" } };
  const raiz = dirCon([p]);
  const cfgReal = { ...cfg, pages: { baseUrl: "https://prueba.github.io/sinlinea" } };
  const r = await ejecutarRegenerar({ config: cfgReal, raiz, ahora, render: async (x) => ({ ...imagenDe(x), url: `https://prueba.github.io/sinlinea/img/${x.id}.jpg` }), log, version: 1 });
  assert.deepEqual(r.renderizados, [p.id]);
});

test("Regenerar ilustración con la misma escena vuelve a renderizar (C1)", async () => {
  const descripcion = "Canal de Panamá desde Miraflores";
  const hashDesc = hashTexto(descripcion);
  const ilustracionBase = { descripcion, usar: true, ruta: `public/ilus/${base.id}.jpg`, hashDescripcion: null, proveedor: "gemini", modelo: "m", generada: ahora.toISOString(), error: null };
  // El hash de la imagen ya está al día para la descripción actual (hashDescripcion == hashDesc);
  // en el post real hashDescripcion se puso en null (p. ej. al pulsar "Regenerar ilustración").
  const imagenAlDia = imagenDe({ ...base, ilustracion: { ...ilustracionBase, hashDescripcion: hashDesc } }, 1);
  const post = { ...base, ilustracion: ilustracionBase, imagen: imagenAlDia };
  const raiz = dirCon([post]);
  const ilustrador = { async generar() { return Buffer.from("00", "hex"); } };
  const guardar = async () => {};
  const r = await ejecutarRegenerar({ config: cfg, raiz, ahora, render: async (x) => imagenDe(x, 1), log, version: 1, ilustrador, guardar });
  assert.deepEqual(r.renderizados, [post.id]);
  const guardado = leerPosts(path.join(raiz, "posts"))[0];
  assert.equal(guardado.ilustracion.hashDescripcion, hashTexto(descripcion));
});

test("(I1) al tercer fallo consecutivo la ilustración se desactiva (usar=false)", async () => {
  const conFallosPrevios = {
    ...base,
    ilustracion: { descripcion: "Escena", usar: true, ruta: null, hashDescripcion: null, proveedor: null, modelo: null, generada: null, error: { mensaje: "previo", fecha: "2026-09-06T00:00:00.000Z", intentos: 2 } },
  };
  const raiz = dirCon([conFallosPrevios]);
  const ilustrador = { async generar() { throw new Error("Gemini respondió 500: caído"); } };
  await ejecutarRegenerar({ config: cfg, raiz, ahora, render: async (x) => imagenDe(x), log, version: 1, ilustrador, guardar: async () => {} });
  const guardado = leerPosts(path.join(raiz, "posts"))[0];
  assert.equal(guardado.ilustracion.error.intentos, 3);
  assert.equal(guardado.ilustracion.usar, false);
});

test("(M5) REGENERAR no supera ilustraciones.maxPorCorrida llamadas a Gemini por corrida", async () => {
  const posts = Array.from({ length: 6 }, (_, i) => ({
    ...base, id: base.id.slice(0, -4) + String(1000 + i),
    ilustracion: { descripcion: `Escena ${i}`, usar: true, ruta: null, hashDescripcion: null, proveedor: null, modelo: null, generada: null, error: null },
  }));
  const raiz = dirCon(posts);
  const llamadas = [];
  const ilustrador = { async generar(d) { llamadas.push(d); return Buffer.from("00", "hex"); } };
  const cfgConTope = { ...cfg, ilustraciones: { ...cfg.ilustraciones, maxPorCorrida: 4 } };
  await ejecutarRegenerar({ config: cfgConTope, raiz, ahora, render: async (x) => imagenDe(x), log, version: 1, ilustrador, guardar: async () => {} });
  assert.equal(llamadas.length, 4);
});

test("regenera la ilustración cuando cambió la escena y no llama con usar=false", async () => {
  const conIlus = { ...base, imagen: imagenDe(base), ilustracion: { descripcion: "Nueva escena", usar: true, ruta: "public/ilus/a.jpg", hashDescripcion: "0000000000000000", proveedor: "gemini", modelo: "m", generada: ahora.toISOString(), error: null } };
  const apagada = { ...base, id: base.id.slice(0, -4) + "0009", imagen: imagenDe({ ...base, id: base.id.slice(0, -4) + "0009" }), ilustracion: { descripcion: "Otra", usar: false, ruta: null, hashDescripcion: null, proveedor: null, modelo: null, generada: null, error: null } };
  const raiz = dirCon([conIlus, apagada]);
  const llamadas = [];
  const ilustrador = { async generar(d) { llamadas.push(d); return Buffer.from("00", "hex"); } };
  const guardadas = [];
  const guardar = async (buf, ruta) => { guardadas.push(ruta); };
  const r = await ejecutarRegenerar({ config: cfg, raiz, ahora, render: async (x) => imagenDe(x), log, version: 1, ilustrador, guardar });
  assert.deepEqual(llamadas, ["Nueva escena"]);
  assert.ok(guardadas[0].endsWith(path.join("public", "ilus", `${conIlus.id}.jpg`)));
  assert.deepEqual(r.renderizados, [conIlus.id]);
  const posts = Object.fromEntries(leerPosts(path.join(raiz, "posts")).map((p) => [p.id, p]));
  assert.equal(posts[conIlus.id].ilustracion.hashDescripcion, hashTexto("Nueva escena"));
});

test("(D1) si el ilustrador lanza, el post conserva usar y el render de los pendientes no se bloquea", async () => {
  const conIlusQueFalla = {
    ...base,
    ilustracion: { descripcion: "Escena que falla", usar: true, ruta: null, hashDescripcion: null, proveedor: null, modelo: null, generada: null, error: null },
  };
  const otroPendiente = { ...base, id: base.id.slice(0, -4) + "0010", imagen: null };
  const raiz = dirCon([conIlusQueFalla, otroPendiente]);
  const ilustrador = { async generar() { throw new Error("Gemini respondió 500: caído"); } };
  const renderizados = [];
  const render = async (p) => { renderizados.push(p.id); return imagenDe(p); };
  const r = await ejecutarRegenerar({ config: cfg, raiz, ahora, render, log, version: 1, ilustrador, guardar: async () => {} });
  const posts = Object.fromEntries(leerPosts(path.join(raiz, "posts")).map((p) => [p.id, p]));
  const falladoPost = posts[conIlusQueFalla.id];
  assert.equal(falladoPost.ilustracion.usar, true, "con menos de 3 intentos, usar se conserva");
  assert.match(falladoPost.ilustracion.error.mensaje, /500/);
  assert.ok(!Number.isNaN(Date.parse(falladoPost.ilustracion.error.fecha)));
  assert.equal(falladoPost.ilustracion.error.intentos, 1);
  assert.ok(renderizados.includes(otroPendiente.id), "el render del otro post pendiente se ejecuta igual");
  assert.deepEqual(r.renderizados.sort(), [conIlusQueFalla.id, otroPendiente.id].sort());
});

test("si el render avisa que el titular no cabe, REGENERAR acorta con Claude, guarda el titular nuevo y renderiza", async () => {
  const largo = { ...base, id: base.id.slice(0, -4) + "0301", titular: "Titular que no cabe", imagen: null };
  const raiz = dirCon([largo]);
  const render = async (p) => {
    if (p.titular === "Titular que no cabe") throw Object.assign(new Error("El titular no cabe en 3 líneas"), { code: "TEXTO_NO_CABE", campo: "titular" });
    return imagenDe(p);
  };
  const r = await ejecutarRegenerar({ config: cfg, raiz, ahora, render, log, version: 1, acortar: async () => ({ titular: "Titular corto", bajada: "Bajada corta" }) });
  assert.deepEqual(r.renderizados, [largo.id]);
  const guardado = leerPosts(path.join(raiz, "posts"))[0];
  assert.equal(guardado.titular, "Titular corto");
  assert.equal(guardado.estado, "borrador");
  assert.equal(guardado.imagen.hash, hashImagen(guardado, 1));
  const sin = await ejecutarRegenerar({ config: cfg, raiz: dirCon([largo]), ahora, render, log, version: 1 });
  assert.deepEqual(sin.fallidos, [largo.id]);
});

test("si el render sigue fallando tras acortar, REGENERAR guarda el post en error pero con el texto ya acortado", async () => {
  const largo = { ...base, id: base.id.slice(0, -4) + "0302", titular: "T".repeat(70), bajada: "B".repeat(130), imagen: null };
  const raiz = dirCon([largo]);
  const render = async () => { throw Object.assign(new Error("La bajada no cabe en 2 líneas"), { code: "TEXTO_NO_CABE", campo: "bajada" }); };
  const r = await ejecutarRegenerar({ config: cfg, raiz, ahora, render, log, version: 1, acortar: async () => ({ titular: "Titular corto", bajada: "Bajada corta" }) });
  assert.deepEqual(r.fallidos, [largo.id]);
  const guardado = leerPosts(path.join(raiz, "posts"))[0];
  assert.equal(guardado.estado, "error");
  assert.equal(guardado.titular, "Titular corto");
  assert.equal(guardado.bajada, "Bajada corta");
});

const sinEscena = (sufijo, extra = {}) => ({ ...base, id: base.id.slice(0, -4) + sufijo, imagen: null,
  ilustracion: { descripcion: "", usar: true, ruta: null, hashDescripcion: null, proveedor: null, modelo: null, generada: null, error: null, ...extra } });

test("un post con usar=true y escena vacía recibe la escena de Claude, la ilustración de Gemini y el render", async () => {
  const p = sinEscena("0401");
  const raiz = dirCon([p]);
  const ilustrador = { llamadas: [], async generar(d) { this.llamadas.push(d); return Buffer.from("ffd8ffd9", "hex"); } };
  const escenas = [];
  const redactarEscena = async (a) => { escenas.push(a); return "Vehículos oficiales frente a un edificio público"; };
  const r = await ejecutarRegenerar({ config: cfg, raiz, ahora, render: async (q) => imagenDe(q), log, version: 1, ilustrador, guardar: async () => {}, redactarEscena });
  assert.deepEqual(escenas.map((a) => a.titular), [p.titular]);
  assert.deepEqual(ilustrador.llamadas, ["Vehículos oficiales frente a un edificio público"]);
  const guardado = leerPosts(path.join(raiz, "posts"))[0];
  assert.equal(guardado.ilustracion.descripcion, "Vehículos oficiales frente a un edificio público");
  assert.equal(guardado.ilustracion.hashDescripcion, hashTexto(guardado.ilustracion.descripcion));
  assert.ok(guardado.ilustracion.ruta);
  assert.deepEqual(r.renderizados, [p.id]);
});

test("sin redactarEscena (sin clave de Claude) un post con escena vacía no llama a Gemini y queda igual", async () => {
  const p = sinEscena("0402");
  const raiz = dirCon([p]);
  const ilustrador = { llamadas: [], async generar(d) { this.llamadas.push(d); return Buffer.from("ffd8ffd9", "hex"); } };
  await ejecutarRegenerar({ config: cfg, raiz, ahora, render: async (q) => imagenDe(q), log, version: 1, ilustrador, guardar: async () => {} });
  assert.deepEqual(ilustrador.llamadas, []);
  assert.equal(leerPosts(path.join(raiz, "posts"))[0].ilustracion.descripcion, "");
});

test("si Claude no logra redactar la escena, se anota el error con intentos y se respeta el enfriamiento de 1 h", async () => {
  const p = sinEscena("0403");
  const raiz = dirCon([p]);
  const ilustrador = { llamadas: [], async generar(d) { this.llamadas.push(d); return Buffer.from("ffd8ffd9", "hex"); } };
  let pedidas = 0;
  const redactarEscena = async () => { pedidas++; throw new Error("Claude no disponible"); };
  await ejecutarRegenerar({ config: cfg, raiz, ahora, render: async (q) => imagenDe(q), log, version: 1, ilustrador, guardar: async () => {}, redactarEscena });
  const guardado = leerPosts(path.join(raiz, "posts"))[0];
  assert.equal(pedidas, 1);
  assert.deepEqual(ilustrador.llamadas, []);
  assert.equal(guardado.ilustracion.usar, true);
  assert.match(guardado.ilustracion.error.mensaje, /Claude no disponible/);
  assert.equal(guardado.ilustracion.error.intentos, 1);
  await ejecutarRegenerar({ config: cfg, raiz, ahora: new Date(ahora.getTime() + 10 * 60000), render: async (q) => imagenDe(q), log, version: 1, ilustrador, guardar: async () => {}, redactarEscena });
  assert.equal(pedidas, 1, "dentro de la hora no se vuelve a pedir");
  const tercero = sinEscena("0404", { error: { mensaje: "x", fecha: new Date(ahora.getTime() - 2 * 3600000).toISOString(), intentos: 2 } });
  const raiz2 = dirCon([tercero]);
  await ejecutarRegenerar({ config: cfg, raiz: raiz2, ahora, render: async (q) => imagenDe(q), log, version: 1, ilustrador, guardar: async () => {}, redactarEscena });
  assert.equal(leerPosts(path.join(raiz2, "posts"))[0].ilustracion.usar, false, "al tercer fallo se desactiva");
});

test("la redacción de escenas respeta ilustraciones.maxPorCorrida por corrida", async () => {
  const posts = ["0501", "0502", "0503", "0504", "0505", "0506"].map((s) => sinEscena(s));
  const raiz = dirCon(posts);
  const ilustrador = { llamadas: [], async generar(d) { this.llamadas.push(d); return Buffer.from("ffd8ffd9", "hex"); } };
  let pedidas = 0;
  const redactarEscena = async () => { pedidas++; return `Escena ${pedidas}`; };
  const config = { ...cfg, ilustraciones: { ...cfg.ilustraciones, maxPorCorrida: 4 } };
  await ejecutarRegenerar({ config, raiz, ahora, render: async (q) => imagenDe(q), log, version: 1, ilustrador, guardar: async () => {}, redactarEscena });
  assert.equal(pedidas, 4, "solo 4 escenas por corrida");
  assert.equal(ilustrador.llamadas.length, 4);
  assert.equal(leerPosts(path.join(raiz, "posts")).filter((p) => p.ilustracion.descripcion === "").length, 2, "las otras dos esperan a la siguiente hora");
});

test("(M1) REGENERAR solo toca los posts de su cuenta; los antiguos sin cuenta pertenecen a la principal", async () => {
  const mio = { ...base, id: base.id.slice(0, -4) + "0601", imagen: null };
  const ajeno = { ...base, id: base.id.slice(0, -4) + "0602", cuenta: "prueba", imagen: null };
  const raiz = dirCon([mio, ajeno]);
  const renderizados = [];
  const r = await ejecutarRegenerar({ config: cfg, raiz, ahora, render: async (p) => { renderizados.push(p.id); return imagenDe(p); }, log, version: 1 });
  assert.deepEqual(r.renderizados, [mio.id]);
  assert.deepEqual(renderizados, [mio.id]);
});

test("(M1) regenerarCuentas procesa todas las cuentas y un fallo en una no bloquea a las demás", async () => {
  const raiz = raizConCuentas({ cuentas: ["sinlinea", "prueba"], prefijo: "regen-" });
  const configuracion = cargarConfiguracion(raiz);
  const p1 = { ...base, id: base.id.slice(0, -4) + "0611", cuenta: "sinlinea", imagen: null };
  const p2 = { ...base, id: base.id.slice(0, -4) + "0612", cuenta: "prueba", imagen: null };
  const { escribirPost } = await import("../src/lib/posts.mjs");
  for (const p of [p1, p2]) escribirPost(path.join(raiz, "posts"), p);
  const r = await regenerarCuentas({
    configuracion, raiz, ahora, log, version: 1,
    render: async (p) => imagenDe(p),
    ilustradorDe: (config) => { if (config.cuenta === "sinlinea") throw new Error("Gemini mal configurado para sinlinea"); return null; },
  });
  assert.match(r.resultados.sinlinea.error, /Gemini mal configurado/);
  assert.deepEqual(r.resultados.prueba.renderizados, [p2.id]);
});

test("(despliegue) el error de una cuenta en regenerarCuentas se guarda sin tokens ni claves", async () => {
  const raiz = raizConCuentas({ cuentas: ["sinlinea"], prefijo: "regen-sec-" });
  const configuracion = cargarConfiguracion(raiz);
  const token = "IGAAR" + "x".repeat(60);
  const r = await regenerarCuentas({ configuracion, raiz, ahora, log, version: 1, render: async (p) => imagenDe(p), ilustradorDe: () => { throw new Error(`token ${token} inválido`); } });
  assert.equal(r.resultados.sinlinea.error.includes(token), false);
  assert.match(r.resultados.sinlinea.error, /\[secreto\]/);
});

test("(M2) REGENERAR vuelve a dibujar un post cuyo imagen.estilo no coincide con los colores/logo actuales de la cuenta; sin estilo guardado no lo toca", async () => {
  const conEstilo = { ...base, id: base.id.slice(0, -4) + "0901", imagen: { ...imagenDe({ ...base, id: base.id.slice(0, -4) + "0901" }), estilo: "0000000000000000" } };
  const sinEstilo = { ...base, id: base.id.slice(0, -4) + "0902", imagen: imagenDe({ ...base, id: base.id.slice(0, -4) + "0902" }) };
  const raiz = dirCon([conEstilo, sinEstilo]);
  const r = await ejecutarRegenerar({ config: cfg, raiz, ahora, render: async (p) => ({ ...imagenDe(p), estilo: "1111111111111111" }), log, version: 1, estiloActual: "1111111111111111" });
  assert.deepEqual(r.renderizados, [conEstilo.id]);
  const posts = Object.fromEntries(leerPosts(path.join(raiz, "posts")).map((p) => [p.id, p]));
  assert.equal(posts[conEstilo.id].imagen.estilo, "1111111111111111");
  assert.equal(posts[sinEstilo.id].imagen.estilo, undefined);
});

test("(plantillas) REGENERAR: dato y titular se comparan con la versión de su plantilla y no piden ilustración a Gemini", async () => {
  const leerVersion = (ruta) => Number(fs.readFileSync(ruta, "utf8").match(/data-version="(\d+)"/)[1]);
  const vPost = leerVersion("templates/post.html");
  const vTarjeta = leerVersion("templates/tarjeta.html");
  assert.notEqual(vPost, vTarjeta, "la prueba solo tiene sentido si las versiones difieren");
  const id = (n) => base.id.slice(0, -4) + String(n).padStart(4, "0");
  const conIlus = { descripcion: "Fachada de la Asamblea", usar: true, ruta: null, hashDescripcion: null, proveedor: null, modelo: null, generada: null, error: null };
  const foto = { ...base, id: id(1), plantilla: "foto" };
  const titular = { ...base, id: id(2), plantilla: "titular", ilustracion: conIlus };
  const dato = { ...base, id: id(3), plantilla: "dato", dato: { cifra: "47%", frase: "de los hogares" } };
  const alDia = [
    { ...foto, imagen: imagenDe(foto, vPost) },
    { ...titular, imagen: imagenDe(titular, vTarjeta) },
    { ...dato, imagen: imagenDe(dato, vTarjeta) },
  ];
  const raiz = dirCon(alDia);
  fs.mkdirSync(path.join(raiz, "templates"), { recursive: true });
  for (const t of ["templates/post.html", "templates/tarjeta.html"]) fs.copyFileSync(t, path.join(raiz, t));
  const renderizados = [];
  let gemini = 0;
  const ilustrador = { generar: async () => { gemini++; return Buffer.from("x"); } };
  const r = await ejecutarRegenerar({ config: cfg, raiz, ahora, render: async (p) => { renderizados.push(p.id); return imagenDe(p, vTarjeta); }, log, ilustrador, guardar: async () => {} });
  assert.deepEqual(r.renderizados, [], "ninguna está desactualizada: cada una lleva la versión de su propia plantilla");
  assert.equal(gemini, 0, "una tarjeta no usa ilustración: no se gasta una llamada a Gemini");
});

test("(glosas) REGENERAR: la glosa se compara con la versión de templates/garza.html y no pide escena ni ilustración", async () => {
  const leerVersion = (ruta) => Number(fs.readFileSync(ruta, "utf8").match(/data-version="(\d+)"/)[1]);
  const vPost = leerVersion("templates/post.html");
  const vGarza = leerVersion("templates/garza.html");
  const id = (n) => base.id.slice(0, -4) + String(n).padStart(4, "0");
  const glosa = { ...base, id: id(7), formato: "glosa", ilustracion: null, glosa: { versos: ["Trece ministerios andan", "en camioneta alquilada;", "el pueblo a pie, sin más nada,", "pagando lo que ellos mandan."], esquema: "ABBA", sobre: { id: id(1), titular: "Ministerios gastan" } } };
  const raiz = dirCon([{ ...glosa, imagen: imagenDe(glosa, vGarza) }, { ...base, id: id(8), imagen: imagenDe({ ...base, id: id(8) }, vPost) }]);
  fs.mkdirSync(path.join(raiz, "templates"), { recursive: true });
  for (const t of ["templates/post.html", "templates/tarjeta.html", "templates/garza.html"]) fs.copyFileSync(t, path.join(raiz, t));
  let gemini = 0;
  const renderizados = [];
  const r = await ejecutarRegenerar({ config: cfg, raiz, ahora, render: async (p) => { renderizados.push(p.id); return imagenDe(p, p.formato === "glosa" ? vGarza : vPost); }, log, ilustrador: { generar: async () => { gemini++; return Buffer.from("x"); } }, guardar: async () => {}, redactarEscena: async () => "escena" });
  assert.deepEqual(r.renderizados, [], "ninguna está desactualizada: cada una lleva la versión de su plantilla");
  assert.equal(gemini, 0);
  // Si cambia la versión de la plantilla de la glosa, solo la glosa se redibuja.
  const raiz2 = dirCon([{ ...glosa, imagen: imagenDe(glosa, vGarza - 1) }, { ...base, id: id(8), imagen: imagenDe({ ...base, id: id(8) }, vPost) }]);
  fs.mkdirSync(path.join(raiz2, "templates"), { recursive: true });
  for (const t of ["templates/post.html", "templates/tarjeta.html", "templates/garza.html"]) fs.copyFileSync(t, path.join(raiz2, t));
  const r2 = await ejecutarRegenerar({ config: cfg, raiz: raiz2, ahora, render: async (p) => imagenDe(p, p.formato === "glosa" ? vGarza : vPost), log });
  assert.deepEqual(r2.renderizados, [id(7)]);
});

test("(glosas) REGENERAR: cambiar el dibujo de la garza conservando el nombre del archivo redibuja la glosa; el mismo dibujo, no", async () => {
  const vGarza = Number(fs.readFileSync("templates/garza.html", "utf8").match(/data-version="(\d+)"/)[1]);
  const id = base.id.slice(0, -4) + "0077";
  const cfgGarza = { ...cfg, rutas: { ...(cfg.rutas || {}), personaje: "cuentas/sinlinea/garza.png" } };
  const glosa = { ...base, id, formato: "glosa", ilustracion: null, glosa: { versos: ["Trece ministerios andan", "en camioneta alquilada;", "el pueblo a pie, sin más nada,", "pagando lo que ellos mandan."], esquema: "ABBA", sobre: { id: base.id, titular: "Ministerios gastan" } } };
  const raiz = dirCon([]);
  fs.mkdirSync(path.join(raiz, "templates"), { recursive: true });
  for (const t of ["templates/post.html", "templates/tarjeta.html", "templates/garza.html"]) fs.copyFileSync(t, path.join(raiz, t));
  const dibujo = path.join(raiz, "cuentas/sinlinea/garza.png");
  fs.mkdirSync(path.dirname(dibujo), { recursive: true });
  fs.writeFileSync(dibujo, Buffer.from("garza generada"));
  const sello = () => estiloGlosa(cfgGarza, { logoUrl: null, personajeUrl: urlPersonaje(cfgGarza, raiz), personajeHuella: huellaPersonaje(cfgGarza, raiz) });
  escribirPost(path.join(raiz, "posts"), { ...glosa, imagen: { ...imagenDe(glosa, vGarza), estilo: sello() } });
  const igual = await ejecutarRegenerar({ config: cfgGarza, raiz, ahora, render: async (p) => imagenDe(p, vGarza), log });
  assert.deepEqual(igual.renderizados, [], "mismo dibujo: nada que redibujar");
  fs.writeFileSync(dibujo, Buffer.from("garza dibujada a mano"));
  const cambiado = await ejecutarRegenerar({ config: cfgGarza, raiz, ahora, render: async (p) => ({ ...imagenDe(p, vGarza), estilo: sello() }), log });
  assert.deepEqual(cambiado.renderizados, [id], "nuevo dibujo: la glosa se redibuja");
  assert.equal(JSON.parse(fs.readFileSync(path.join(raiz, "posts", `${id}.json`), "utf8")).imagen.estilo, sello());
});

test("(escrita) REGENERAR: la plantilla «escrita» y la glosa con diseño «escrita» se comparan con la versión de escrita.html", async () => {
  const leerVersion = (ruta) => Number(fs.readFileSync(ruta, "utf8").match(/data-version="(\d+)"/)[1]);
  const vPost = leerVersion("templates/post.html");
  const vGarza = leerVersion("templates/garza.html");
  const vEscrita = 41; // distinta de todas las demás para que la prueba distinga de qué plantilla sale cada versión
  const id = (n) => base.id.slice(0, -4) + String(n).padStart(4, "0");
  const noticia = { ...base, id: id(21), plantilla: "escrita", ilustracion: null, foto: { ruta: `fotos/${id(21)}.jpg`, origen: "https://www.prensa.com/x", medio: "La Prensa" } };
  const glosa = { ...base, id: id(22), formato: "glosa", ilustracion: null, glosa: { versos: ["Trece ministerios andan", "en camioneta alquilada;", "el pueblo a pie, sin más nada,", "pagando lo que ellos mandan."], esquema: "ABBA", sobre: { id: id(21), titular: "Ministerios gastan" } } };
  const foto = { ...base, id: id(23) };
  const preparar = (posts) => {
    const raiz = dirCon(posts);
    fs.mkdirSync(path.join(raiz, "templates"), { recursive: true });
    for (const t of ["templates/post.html", "templates/tarjeta.html", "templates/garza.html"]) fs.copyFileSync(t, path.join(raiz, t));
    fs.writeFileSync(path.join(raiz, "templates/escrita.html"), fs.readFileSync("templates/escrita.html", "utf8").replace(/data-version="\d+"/, `data-version="${vEscrita}"`));
    return raiz;
  };
  const cfgEscrita = { ...cfg, glosas: { ...cfg.glosas, diseno: "escrita" } };
  const alDia = [{ ...noticia, imagen: imagenDe(noticia, vEscrita) }, { ...glosa, imagen: imagenDe(glosa, vEscrita) }, { ...foto, imagen: imagenDe(foto, vPost) }];
  const r = await ejecutarRegenerar({ config: cfgEscrita, raiz: preparar(alDia), ahora, render: async (p) => imagenDe(p, vEscrita), log });
  assert.deepEqual(r.renderizados, [], "cada una lleva la versión de su plantilla");
  // Con la glosa en garza (o sin el campo), su versión es la de garza.html: la dibujada con escrita.html está desfasada.
  const r2 = await ejecutarRegenerar({ config: cfg, raiz: preparar(alDia), ahora, render: async (p) => imagenDe(p, p.formato === "glosa" ? vGarza : vEscrita), log });
  assert.deepEqual(r2.renderizados, [id(22)]);
});
