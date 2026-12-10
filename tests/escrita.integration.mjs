// Render real con Chromium de la plantilla «escrita» (templates/escrita.html): la publicación escrita de Sin Línea, con
// cabecera de perfil, titular en Instrument Sans, la foto real de la noticia y su crédito; y la glosa de La Garza en el
// mismo estilo (G1: los versos, la firma y la foto). Texto largo que se achica, error claro si no cabe, y el enrutado
// desde renderizarPost y renderizarGlosa sin tocar a las cuentas que siguen con la garza.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { pathToFileURL } from "node:url";
import { abrirNavegador, renderizarEscrita, renderizarPost, renderizarGlosa, construirHtmlEscrita, RUTA_PLANTILLA_ESCRITA, RUTA_PLANTILLA_GARZA, versionPlantilla } from "../src/lib/render.mjs";
import { cargarConfiguracion } from "../src/lib/config.mjs";
import { rutaFoto } from "../src/lib/posts.mjs";
import { hashImagen } from "../src/lib/estados.mjs";

const base = JSON.parse(fs.readFileSync("tests/fixtures/post-ejemplo.json", "utf8"));
const cuenta = cargarConfiguracion(".").cuentas.find((c) => c.cuenta === "sinlinea");
const personaje = { nombre: "La Garza María", cargo: "comentarista del Palacio" };
const cfg = { ...cuenta, pages: { baseUrl: "https://prueba.github.io/sinlinea" }, glosas: { ...cuenta.glosas, activo: true, diseno: "escrita", personaje } };
const cfgGarza = { ...cfg, glosas: { ...cfg.glosas, diseno: "garza" } };
let navegador;
before(async () => { navegador = await abrirNavegador(); fs.mkdirSync("temp", { recursive: true }); });
after(async () => { await navegador?.close(); });

const idNoticia = base.id.slice(0, -4) + "e001";
const idGlosa = base.id.slice(0, -4) + "e002";
function raizTemporal() {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "escrita-"));
  for (const d of ["templates", "assets/fonts", "cuentas/sinlinea", "fotos"]) fs.mkdirSync(path.join(raiz, d), { recursive: true });
  for (const t of [RUTA_PLANTILLA_ESCRITA, RUTA_PLANTILLA_GARZA]) fs.copyFileSync(t, path.join(raiz, t));
  for (const f of fs.readdirSync("assets/fonts")) fs.copyFileSync(path.join("assets/fonts", f), path.join(raiz, "assets/fonts", f));
  for (const f of ["logo.png", "garza.png"]) fs.copyFileSync(path.join("cuentas/sinlinea", f), path.join(raiz, "cuentas/sinlinea", f));
  for (const id of [idNoticia, idGlosa]) fs.copyFileSync("tests/fixtures/foto-nota.jpg", path.join(raiz, rutaFoto(id)));
  return raiz;
}

const foto = (id) => ({ ruta: rutaFoto(id), origen: "https://www.laestrella.com.pa/nacional/avioneta-chame", medio: "La Estrella de Panamá", ancho: 1200, alto: 800 });
const noticia = { ...base, id: idNoticia, cuenta: "sinlinea", plantilla: "escrita", titular: "Avioneta aterriza de emergencia en Chame; hay heridos leves", foto: foto(idNoticia) };
const sinFoto = { ...noticia, foto: null };
const versos = ["Dicen que vuelve la mina", "con su cobre y su promesa;", "lo que el pueblo sacó de la mesa", "hoy lo entran por la cocina."];
const glosa = { ...base, id: idGlosa, cuenta: "sinlinea", formato: "glosa", ilustracion: null, titular: "Dicen que vuelve la mina", foto: foto(idGlosa),
  glosa: { versos, esquema: "ABBA", sobre: { id: idNoticia, titular: "First Quantum se prepara para reabrir Cobre Panamá en 2027" } } };

// Abre la plantilla ya ajustada y devuelve lo que se necesita medir.
async function medir(post, config = cfg) {
  const raiz = raizTemporal();
  const html = construirHtmlEscrita(post, config, { plantilla: fs.readFileSync(RUTA_PLANTILLA_ESCRITA, "utf8"), baseHref: pathToFileURL(raiz + path.sep).href, logoUrl: "cuentas/sinlinea/logo.png" });
  const ruta = path.join(raiz, "medir.html");
  fs.writeFileSync(ruta, html);
  const page = await navegador.newPage({ viewport: { width: 1080, height: 1350 } });
  try {
    await page.goto(pathToFileURL(ruta).href);
    await page.waitForSelector('body[data-listo="1"]');
    return await page.evaluate(() => {
      const q = (s) => document.querySelector(s);
      const visible = (el) => Boolean(el) && getComputedStyle(el).display !== "none";
      const caja = (s) => (visible(q(s)) ? q(s).getBoundingClientRect().toJSON() : null);
      const v = q(".versos");
      const t = q(".titular");
      return {
        error: document.body.dataset.error || "",
        perfil: Boolean(q(".perfil")),
        imgs: [...document.querySelectorAll("img")].filter(visible).map((i) => i.className),
        foto: visible(q(".foto")),
        titularPx: visible(t) ? parseFloat(getComputedStyle(t).fontSize) : null,
        versosPx: visible(v) ? parseFloat(getComputedStyle(v).fontSize) : null,
        lineasVersos: visible(v) ? Math.round(v.getBoundingClientRect().height / parseFloat(getComputedStyle(v).lineHeight)) : 0,
        firma: visible(q(".firma")) ? q(".firma").textContent : "",
        pie: visible(q(".pie")) ? q(".pie").textContent : "",
        sobre: q("#sobre")?.textContent ?? "",
        credito: q(".credito")?.textContent ?? "",
        lineasPie: visible(q(".pie")) ? Math.round(q(".pie").getBoundingClientRect().height / parseFloat(getComputedStyle(q(".pie")).lineHeight)) : 0,
        pieRecortado: visible(q(".pie")) ? q(".pie").scrollHeight > q(".pie").clientHeight + 1 || q(".pie").scrollWidth > q(".pie").clientWidth + 1 : false,
        creditoCaja: q(".credito") && q(".credito").getClientRects().length ? (() => { const r = [...q(".credito").getClientRects()]; return { top: Math.min(...r.map((x) => x.top)), bottom: Math.max(...r.map((x) => x.bottom)), left: Math.min(...r.map((x) => x.left)), right: Math.max(...r.map((x) => x.right)) }; })() : null,
        cajas: { perfil: caja(".perfil"), titular: caja(".titular"), versos: caja(".versos"), firma: caja(".firma"), foto: caja(".foto"), pie: caja(".pie") },
      };
    });
  } finally {
    await page.close();
  }
}

test("(escrita) noticia con foto: JPEG 1080x1350, versión 1 de escrita.html y la misma pieza da siempre la misma imagen", async () => {
  const raiz = raizTemporal();
  const a = await renderizarEscrita(noticia, { config: cfg, navegador, raiz, destino: "public/img/a.jpg" });
  const meta = await sharp(path.join(raiz, a.ruta)).metadata();
  assert.equal(meta.width, 1080); assert.equal(meta.height, 1350); assert.equal(meta.format, "jpeg");
  assert.equal(a.version, 1);
  assert.equal(a.version, versionPlantilla(fs.readFileSync(RUTA_PLANTILLA_ESCRITA, "utf8")));
  assert.equal(a.hash, hashImagen(noticia, 1));
  assert.equal(typeof a.estilo, "string");
  assert.equal(a.url, "https://prueba.github.io/sinlinea/img/" + noticia.id + ".jpg");
  const b = await renderizarEscrita(noticia, { config: cfg, navegador, raiz, destino: "public/img/b.jpg" });
  assert.equal(b.hash, a.hash);
  assert.deepEqual(fs.readFileSync(path.join(raiz, b.ruta)), fs.readFileSync(path.join(raiz, a.ruta)), "render determinista");
  fs.copyFileSync(path.join(raiz, a.ruta), path.join("temp", "preview-escrita-noticia.jpg"));
});

test("(escrita) noticia con foto: perfil arriba, titular a 64 px, foto de 760 px y el crédito «Foto: <medio>» debajo", async () => {
  const m = await medir(noticia);
  assert.equal(m.error, "");
  assert.ok(m.perfil);
  assert.equal(m.titularPx, 64);
  assert.ok(m.foto);
  assert.equal(Math.round(m.cajas.foto.height), 760);
  assert.equal(Math.round(m.cajas.foto.left), 70);
  assert.equal(Math.round(m.cajas.foto.right), 1010);
  assert.equal(m.pie, "Foto: La Estrella de Panamá");
  assert.ok(m.cajas.titular.top >= m.cajas.perfil.bottom, "el titular va debajo del perfil");
  assert.ok(m.cajas.foto.top >= m.cajas.titular.bottom, "la foto va debajo del titular");
  assert.ok(m.cajas.pie.top >= m.cajas.foto.bottom && m.cajas.pie.bottom <= 1350 - 40, "el crédito va debajo de la foto y dentro de la imagen");
});

test("(escrita) noticia sin foto: no hay ninguna foto ni <img> de foto, y el titular mide al menos 64 px", async () => {
  const m = await medir(sinFoto);
  assert.equal(m.error, "");
  assert.equal(m.foto, false, "sin foto no se dibuja el bloque de la foto");
  assert.deepEqual(m.imgs.filter((c) => c !== "avatar"), [], "el único <img> es el avatar del perfil");
  assert.ok(m.titularPx >= 64, `titular a ${m.titularPx} px`);
  assert.equal(m.pie, "", "sin foto no hay crédito");
  const raiz = raizTemporal();
  const r = await renderizarEscrita(sinFoto, { config: cfg, navegador, raiz });
  fs.copyFileSync(path.join(raiz, r.ruta), path.join("temp", "preview-escrita-sinfoto.jpg"));
});

test("(escrita) glosa con foto: cuatro versos, la firma de La Garza y «Sobre: …» con el crédito de la foto", async () => {
  const m = await medir(glosa);
  assert.equal(m.error, "");
  assert.equal(m.firma, "— La Garza María, comentarista del Palacio");
  assert.ok(m.pie.startsWith("Sobre: "), m.pie);
  assert.equal(m.pie, "Sobre: First Quantum se prepara para reabrir Cobre Panamá en 2027 · Foto: La Estrella de Panamá");
  assert.equal(m.lineasVersos, 4);
  assert.equal(m.versosPx, 54);
  assert.ok(m.foto);
  assert.ok(Math.abs(m.cajas.foto.height - 560) <= 40, `foto de ${m.cajas.foto.height} px en la glosa`);
  assert.ok(m.cajas.firma.top >= m.cajas.versos.bottom && m.cajas.foto.top >= m.cajas.firma.bottom);
  assert.equal(m.titularPx, null, "la glosa no lleva titular");
  const raiz = raizTemporal();
  const r = await renderizarEscrita(glosa, { config: cfg, navegador, raiz });
  assert.equal(r.version, 1);
  fs.copyFileSync(path.join(raiz, r.ruta), path.join("temp", "preview-escrita-glosa.jpg"));
  const s = await renderizarEscrita({ ...glosa, foto: null }, { config: cfg, navegador, raiz, destino: "public/img/glosa-sin-foto.jpg" });
  fs.copyFileSync(path.join(raiz, s.ruta), path.join("temp", "preview-escrita-glosa-sinfoto.jpg"));
});

test("(escrita) el titular largo se achica: con 65 caracteres queda por debajo de 64 px y no lanza error", async () => {
  const largo = { ...noticia, titular: "Contraloría investiga compra de camionetas de lujo del Ministerio" };
  assert.equal(largo.titular.length, 65);
  const m = await medir(largo);
  assert.equal(m.error, "");
  assert.ok(m.titularPx < 64, `titular a ${m.titularPx} px`);
  assert.ok(m.titularPx >= 44);
  assert.ok(m.cajas.pie.bottom <= 1350 - 40, "el crédito sigue dentro de la imagen");
  const raiz = raizTemporal();
  const r = await renderizarEscrita(largo, { config: cfg, navegador, raiz });
  fs.copyFileSync(path.join(raiz, r.ruta), path.join("temp", "preview-escrita-largo.jpg"));
});

test("(escrita) si no cabe: TEXTO_NO_CABE con campo titular (noticia) o glosa (cuatro versos de 120 caracteres)", async () => {
  const raiz = raizTemporal();
  const largo = { ...noticia, titular: "Palabras de prueba ".repeat(30).slice(0, 400) };
  assert.equal(largo.titular.length, 400);
  await assert.rejects(renderizarEscrita(largo, { config: cfg, navegador, raiz }), (e) => e.code === "TEXTO_NO_CABE" && e.campo === "titular");
  await assert.rejects(renderizarEscrita({ ...largo, foto: null }, { config: cfg, navegador, raiz }), (e) => e.code === "TEXTO_NO_CABE" && e.campo === "titular");
  const verso = "verso larguísimo que no cabe ".repeat(5).slice(0, 120);
  const glosaLarga = { ...glosa, glosa: { ...glosa.glosa, versos: [verso, verso, verso, verso] } };
  await assert.rejects(renderizarEscrita(glosaLarga, { config: cfg, navegador, raiz }), (e) => e.code === "TEXTO_NO_CABE" && e.campo === "glosa");
});

test("(escrita) renderizarPost con plantilla «escrita» usa escrita.html", async () => {
  const raiz = raizTemporal();
  const r = await renderizarPost(noticia, { config: cfg, navegador, raiz, destino: "public/img/post.jpg" });
  assert.equal(r.version, 1, "ni post.html ni tarjeta.html: la versión es la de escrita.html");
  const e = await renderizarEscrita(noticia, { config: cfg, navegador, raiz, destino: "public/img/escrita.jpg" });
  assert.deepEqual(fs.readFileSync(path.join(raiz, r.ruta)), fs.readFileSync(path.join(raiz, e.ruta)));
  const m = await medir(noticia);
  assert.ok(m.perfil, "la plantilla tiene la cabecera de perfil");
});

test("(escrita) renderizarGlosa usa escrita.html con glosas.diseno «escrita» y sigue con garza.html con «garza» o sin el campo", async () => {
  const raiz = raizTemporal();
  const escrita = await renderizarEscrita(glosa, { config: cfg, navegador, raiz, destino: "public/img/e.jpg" });
  const conEscrita = await renderizarGlosa(glosa, { config: cfg, navegador, raiz, destino: "public/img/g-escrita.jpg" });
  assert.deepEqual(fs.readFileSync(path.join(raiz, conEscrita.ruta)), fs.readFileSync(path.join(raiz, escrita.ruta)));
  const sinCampo = { ...cfg, glosas: { ...cfg.glosas } };
  delete sinCampo.glosas.diseno;
  for (const [nombre, config] of [["garza", cfgGarza], ["sin campo", sinCampo]]) {
    const g = await renderizarGlosa(glosa, { config, navegador, raiz, destino: `public/img/g-${nombre}.jpg` });
    assert.equal(g.version, versionPlantilla(fs.readFileSync(RUTA_PLANTILLA_GARZA, "utf8")), nombre);
    assert.notDeepEqual(fs.readFileSync(path.join(raiz, g.ruta)), fs.readFileSync(path.join(raiz, escrita.ruta)), `${nombre}: se dibuja con garza.html`);
  }
  assert.notEqual(conEscrita.estilo, (await renderizarGlosa(glosa, { config: cfgGarza, navegador, raiz, destino: "public/img/g2.jpg" })).estilo, "cambiar el diseño de la glosa cambia su sello: REGENERAR la redibuja");
});

test("(escrita) glosa con un «Sobre:» larguísimo: se acorta el titular comentado, nunca el crédito «Foto: <medio>»", async () => {
  const sobre = "La Asamblea Nacional aprueba en tercer debate el proyecto de ley que reforma el Código Electoral, cambia el financiamiento público de los partidos, endurece las sanciones por propaganda anticipada y fija nuevas reglas para las candidaturas de libre postulación en las elecciones de 2029";
  const larga = { ...glosa, glosa: { ...glosa.glosa, sobre: { ...glosa.glosa.sobre, titular: sobre } } };
  const m = await medir(larga);
  assert.equal(m.error, "");
  assert.equal(m.credito, "Foto: La Estrella de Panamá", "el crédito va entero, en su propio elemento");
  assert.ok(m.pie.endsWith(" · Foto: La Estrella de Panamá"), m.pie);
  assert.ok(m.sobre.startsWith("Sobre: La Asamblea Nacional") && m.sobre.endsWith("…"), `se acorta el «Sobre:»: ${m.sobre}`);
  assert.ok(m.lineasPie <= 2, `el pie ocupa ${m.lineasPie} líneas`);
  assert.equal(m.pieRecortado, false, "nada del pie queda oculto");
  assert.ok(m.creditoCaja && m.creditoCaja.top >= m.cajas.pie.top - 1 && m.creditoCaja.bottom <= m.cajas.pie.bottom + 1, "el crédito se ve dentro del pie");
  assert.ok(m.creditoCaja.bottom <= 1350 && m.creditoCaja.right <= 1080 - 70 + 1, "y dentro de la hoja");
  // Sin foto no hay crédito que proteger, pero el «Sobre:» se acorta igual a dos líneas.
  const s = await medir({ ...larga, foto: null });
  assert.equal(s.credito, "");
  assert.ok(s.lineasPie <= 2 && s.sobre.endsWith("…"));
  const raiz = raizTemporal();
  const r = await renderizarEscrita(larga, { config: cfg, navegador, raiz });
  fs.copyFileSync(path.join(raiz, r.ruta), path.join("temp", "preview-escrita-glosa-sobre-largo.jpg"));
});
