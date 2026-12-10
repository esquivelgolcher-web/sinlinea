import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {
  candidatasDeArticulo, senalDeIA, esGenerica, descargarImagen, obtenerFotoDeNota, conCreditoFoto,
} from "../src/lib/fotos.mjs";
import { candidatosDesdeRss, completarCandidato } from "../src/lib/fuentes.mjs";
import { parseFeed } from "../src/lib/rss.mjs";

const aqui = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const html = fs.readFileSync(path.join(aqui, "fixtures/articulo-con-foto.html"), "utf8");
const fotoBuena = fs.readFileSync(path.join(aqui, "fixtures/foto-nota.jpg"));
const URL_NOTA = "https://www.prensa.com/politica/nota-1/";

// JPEG sintético con XMP que declara contenido de IA (trainedAlgorithmicMedia).
async function jpegConXmpIA() {
  const xmp = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
  const base = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#456" } }).jpeg().toBuffer();
  const cabecera = Buffer.from("http://ns.adobe.com/xap/1.0/\0", "latin1");
  const carga = Buffer.concat([cabecera, Buffer.from(xmp, "utf8")]);
  const seg = Buffer.alloc(4);
  seg.writeUInt16BE(0xffe1, 0);
  seg.writeUInt16BE(carga.length + 2, 2);
  return Buffer.concat([base.subarray(0, 2), seg, carga, base.subarray(2)]);
}

function fetchImplDe(mapa) {
  return async (url) => {
    const buf = mapa[url];
    if (!buf) return { ok: false, status: 404, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) };
    return {
      ok: true, status: 200, headers: new Headers({ "content-type": "image/jpeg" }),
      arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    };
  };
}

const OG = "https://www.prensa.com/resizer/v2/mina-asamblea.jpg?auth=abc&width=1200&height=800";
const TW = "https://cdn.prensa.com/2026/12/mina-twitter.jpg";

test("candidatasDeArticulo: og absoluta sin &amp;, luego twitter, con pie", () => {
  const c = candidatasDeArticulo(html, URL_NOTA);
  assert.equal(c.length, 2);
  assert.equal(c[0].url, OG);
  assert.ok(!c[0].url.includes("&amp;"));
  assert.equal(c[1].url, TW);
  assert.match(c[0].pie, /sesión en la Asamblea/);
  assert.match(c[0].pie, /Diputados en el pleno/);
});

test("candidatasDeArticulo: sin duplicados y sin metas", () => {
  const dup = '<meta property="og:image" content="/a.jpg"><meta name="twitter:image" content="/a.jpg">';
  assert.equal(candidatasDeArticulo(dup, URL_NOTA).length, 1);
  assert.deepEqual(candidatasDeArticulo("<html></html>", URL_NOTA), []);
});

test("senalDeIA", async () => {
  const fotoIA = await jpegConXmpIA();
  assert.ok(senalDeIA({ url: "https://x.com/wp/gemini-generated-image-abc.jpg" }));
  assert.ok(senalDeIA({ url: "https://x.com/foto.jpg", pie: "Imagen generada con IA" }));
  assert.ok(senalDeIA({ url: "https://x.com/foto.jpg", bytes: fotoIA }));
  assert.equal(senalDeIA({ url: "https://x.com/media.jpg", pie: "El ministro en la Asamblea" }), null);
  assert.equal(senalDeIA({ url: "https://x.com/foto.jpg", pie: "Sería ideal" }), null);
  assert.equal(senalDeIA({ url: "https://x.com/foto.jpg", bytes: fotoBuena }), null);
});

test("esGenerica", () => {
  assert.equal(esGenerica("https://x.com/logo-prensa.png", new Set()), true);
  assert.equal(esGenerica("https://x.com/a.jpg", new Set(["https://x.com/a.jpg"])), true);
  assert.equal(esGenerica("https://x.com/2026/12/mina.jpg", new Set()), false);
});

test("descargarImagen: valida estado, tipo y tamaño", async () => {
  const ok = await descargarImagen("https://x.com/a.jpg", { fetchImpl: fetchImplDe({ "https://x.com/a.jpg": fotoBuena }) });
  assert.ok(Buffer.isBuffer(ok));
  await assert.rejects(descargarImagen("https://x.com/no.jpg", { fetchImpl: fetchImplDe({}) }));
  await assert.rejects(descargarImagen("https://x.com/a.jpg", { fetchImpl: fetchImplDe({ "https://x.com/a.jpg": fotoBuena }), maxBytes: 100 }));
  const html404 = async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "text/html" }), arrayBuffer: async () => new ArrayBuffer(4) });
  await assert.rejects(descargarImagen("https://x.com/a.jpg", { fetchImpl: html404 }));
});

function entorno() {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "fotos-"));
  return { raiz, fetchText: async () => html };
}

test("obtenerFotoDeNota: guarda la og:image como fotos/<id>.jpg", async () => {
  const { raiz, fetchText } = entorno();
  const r = await obtenerFotoDeNota({
    id: "abc123", url: URL_NOTA, medio: "La Prensa", raiz, fetchText, fetchImpl: fetchImplDe({ [OG]: fotoBuena }),
  });
  assert.equal(r.foto.ruta, "fotos/abc123.jpg");
  assert.equal(r.foto.medio, "La Prensa");
  assert.equal(r.foto.origen, OG);
  assert.ok(r.foto.ancho >= 600);
  assert.ok(fs.existsSync(path.join(raiz, "fotos", "abc123.jpg")));
  const meta = await sharp(path.join(raiz, "fotos", "abc123.jpg")).metadata();
  assert.equal(meta.format, "jpeg");
  assert.ok(meta.width <= 1200);
});

test("obtenerFotoDeNota: og:image de IA se descarta y gana la de twitter", async () => {
  const { raiz, fetchText } = entorno();
  const ia = await jpegConXmpIA();
  const r = await obtenerFotoDeNota({
    id: "x1", url: URL_NOTA, medio: "La Prensa", raiz, fetchText, fetchImpl: fetchImplDe({ [OG]: ia, [TW]: fotoBuena }),
  });
  assert.equal(r.foto.origen, TW);
  assert.ok(r.descartes[0].motivo);
  assert.equal(r.descartes[0].url, OG);
});

test("obtenerFotoDeNota: si falla el artículo usa imagenRss", async () => {
  const { raiz } = entorno();
  const RSS = "https://www.prensa.com/resizer/rss.jpg";
  const r = await obtenerFotoDeNota({
    id: "x2", url: URL_NOTA, imagenRss: RSS, medio: "La Prensa", raiz,
    fetchText: async () => { throw new Error("caído"); }, fetchImpl: fetchImplDe({ [RSS]: fotoBuena }),
  });
  assert.equal(r.foto.origen, RSS);
});

test("obtenerFotoDeNota: foto pequeña, IA, genérica o ya usada => null", async () => {
  const { raiz, fetchText } = entorno();
  const chica = await sharp({ create: { width: 400, height: 300, channels: 3, background: "#789" } }).jpeg().toBuffer();
  const r1 = await obtenerFotoDeNota({ id: "p1", url: URL_NOTA, medio: "M", raiz, fetchText, fetchImpl: fetchImplDe({ [OG]: chica, [TW]: chica }) });
  assert.equal(r1.foto, null);
  assert.equal(r1.descartes.length, 2);
  const ia = await jpegConXmpIA();
  const r2 = await obtenerFotoDeNota({ id: "p2", url: URL_NOTA, medio: "M", raiz, fetchText, fetchImpl: fetchImplDe({ [OG]: ia, [TW]: ia }) });
  assert.equal(r2.foto, null);
  const r3 = await obtenerFotoDeNota({
    id: "p3", url: URL_NOTA, medio: "M", raiz, fetchText, fotosUsadas: new Set([OG, TW]), fetchImpl: fetchImplDe({ [OG]: fotoBuena, [TW]: fotoBuena }),
  });
  assert.equal(r3.foto, null);
  assert.ok(!fs.existsSync(path.join(raiz, "fotos", "p1.jpg")));
});

test("conCreditoFoto", () => {
  assert.equal(conCreditoFoto("Texto\n\n#Panamá", { medio: "La Prensa" }), "Texto\n\nFoto: La Prensa\n\n#Panamá");
  assert.equal(conCreditoFoto("Según La Prensa\n\n#Panamá", { medio: "La Prensa" }), "Según La Prensa\n\nFoto: La Prensa\n\n#Panamá");
  assert.equal(conCreditoFoto("Texto\n\nFoto: La Prensa\n\n#Panamá", { medio: "La Prensa" }), "Texto\n\nFoto: La Prensa\n\n#Panamá");
  assert.equal(conCreditoFoto("Ver AP", { medio: "AP" }), "Ver AP\n\nFoto: AP");
  assert.equal(conCreditoFoto("#Panamá", { medio: "La Prensa" }), "Foto: La Prensa\n\n#Panamá");
  assert.equal(conCreditoFoto("Texto", null), "Texto");
  assert.equal(conCreditoFoto("Texto sin hashtags", { medio: "La Prensa" }), "Texto sin hashtags\n\nFoto: La Prensa");
});

test("fuentes: el candidato lleva imagen del RSS y sobrevive a completarCandidato", () => {
  const xml = fs.readFileSync(path.join(aqui, "fixtures/laprensa.xml"), "utf8");
  const ahora = new Date("2026-09-07T14:00:00Z");
  const fuente = { nombre: "La Prensa", idioma: "es" };
  const [c] = candidatosDesdeRss(parseFeed(xml), fuente, { ahora, maxHoras: 48 });
  assert.equal(c.imagen, "https://www.prensa.com/resizer/foto.jpg");
  const comp = completarCandidato(c, { parrafos: [], titulo: "t" }, { ahora });
  assert.equal(comp.imagen, "https://www.prensa.com/resizer/foto.jpg");
});

test("obtenerFotoDeNota: imagen truncada se descarta y se prueba la siguiente, sin archivo parcial", async () => {
  const { raiz, fetchText } = entorno();
  const truncada = fotoBuena.subarray(0, 4000);
  const r = await obtenerFotoDeNota({
    id: "t1", url: URL_NOTA, medio: "M", raiz, fetchText, fetchImpl: fetchImplDe({ [OG]: truncada, [TW]: fotoBuena }),
  });
  assert.equal(r.foto.origen, TW);
  assert.equal(r.descartes[0].url, OG);
  assert.ok(fs.existsSync(path.join(raiz, "fotos", "t1.jpg")));
});

test("obtenerFotoDeNota: el pie se encuentra con data-src y nombre codificado, y delata la IA", async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "fotos-"));
  const pagina = `<meta property="og:image" content="https://x.com/img/El%20ministro.jpg">
<figure><img data-src="https://x.com/img/El ministro.jpg" alt="foto"><figcaption>Imagen generada con IA</figcaption></figure>`;
  const U = "https://x.com/img/El%20ministro.jpg";
  const r = await obtenerFotoDeNota({
    id: "d1", url: URL_NOTA, medio: "M", raiz, fetchText: async () => pagina, fetchImpl: fetchImplDe({ [U]: fotoBuena }),
  });
  assert.equal(r.foto, null);
  assert.match(r.descartes[0].motivo, /IA|ilustraci/);
});

test("senalDeIA: metadatos IPTC de IA sin importar mayúsculas, también compuestos (relleno generativo) y C2PA", () => {
  for (const valor of ["trainedAlgorithmicMedia", "compositeWithTrainedAlgorithmicMedia", "algorithmicMedia"]) {
    const bytes = Buffer.concat([fotoBuena.subarray(0, 200), Buffer.from(`DigitalSourceType="${valor}"`, "latin1"), fotoBuena.subarray(200)]);
    assert.ok(senalDeIA({ url: "https://x.com/foto.jpg", bytes }), valor);
  }
  const c2pa = Buffer.concat([
    Buffer.from("jumbc2pa\0c2pa.actions\0digitalSourceType", "latin1"),
    Buffer.from("http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia", "latin1"),
  ]);
  assert.ok(senalDeIA({ url: "https://x.com/foto.jpg", bytes: c2pa }));
});

test("senalDeIA: el pie que nombra una herramienta de IA delata la imagen", () => {
  for (const pie of [
    "Imagen hecha con Gemini", "Imagen creada con Midjourney", "Foto: DALL-E", "Foto: DALLE", "Hecha con ChatGPT",
    "Adobe Firefly", "Generada en Stable Diffusion", "stable-diffusion",
  ]) assert.ok(senalDeIA({ url: "https://x.com/foto.jpg", pie }), pie);
  assert.equal(senalDeIA({ url: "https://x.com/foto.jpg", pie: "Signo Géminis en el horóscopo del ministro" }), null);
  assert.equal(senalDeIA({ url: "https://x.com/foto.jpg", pie: "El diputado Geminiano Pérez en el pleno" }), null);
});

test("candidatasDeArticulo: src no se confunde con data-src y se revisan todas las variantes", () => {
  const pagina = `<meta property="og:image" content="https://x.com/img/b.jpg">
<figure><img data-src="https://x.com/img/otra.jpg" src="https://x.com/img/b.jpg" alt="Imagen generada con IA"><figcaption>Creada con Midjourney</figcaption></figure>`;
  const [c] = candidatasDeArticulo(pagina, URL_NOTA);
  assert.match(c.pie, /generada con IA/);
  assert.match(c.pie, /Midjourney/);
  assert.ok(senalDeIA(c));
});

test("obtenerFotoDeNota: la foto se guarda a 1200 px de ancho como máximo", async () => {
  const { raiz, fetchText } = entorno();
  const grande = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: "#567" } }).jpeg().toBuffer();
  const r = await obtenerFotoDeNota({ id: "g1", url: URL_NOTA, medio: "M", raiz, fetchText, fetchImpl: fetchImplDe({ [OG]: grande }) });
  assert.equal(r.foto.ancho, 1200);
  const meta = await sharp(path.join(raiz, "fotos", "g1.jpg")).metadata();
  assert.equal(meta.width, 1200);
});

test("captionConCredito: recorta el texto (no el crédito) para que el caption completo quepa en 2200", async () => {
  const { captionConCredito } = await import("../src/lib/fotos.mjs");
  const { componerCaption, LIMITES } = await import("../src/lib/caption.mjs");
  const foto = { medio: "La Prensa" };
  const corto = captionConCredito({ caption: "Texto", medio: "La Prensa", hashtags: ["#Panamá"], foto });
  assert.deepEqual(corto, { caption: "Texto\n\nFoto: La Prensa", hashtags: ["#Panamá"], recortado: false });
  const largo = ["a".repeat(1000), "b".repeat(1000), "c".repeat(150)].join("\n\n");
  const r = captionConCredito({ caption: largo, medio: "La Prensa", hashtags: ["#Panamá", "#Noticias"], foto });
  assert.equal(r.recortado, true);
  assert.match(r.caption, /\n\nFoto: La Prensa$/);
  assert.ok(componerCaption({ caption: r.caption, medio: "La Prensa", hashtags: r.hashtags }).length <= LIMITES.caracteres);
  // Un solo párrafo largo: se corta con «…», el crédito queda entero.
  const uno = captionConCredito({ caption: "x".repeat(2170), medio: "La Prensa", hashtags: ["#Panamá"], foto });
  assert.match(uno.caption, /…\n\nFoto: La Prensa$/);
  assert.ok(componerCaption({ caption: uno.caption, medio: "La Prensa", hashtags: uno.hashtags }).length <= LIMITES.caracteres);
  assert.deepEqual(captionConCredito({ caption: "Texto", medio: "M", hashtags: [], foto: null }), { caption: "Texto", hashtags: [], recortado: false });
});
