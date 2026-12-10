// La foto de la nota, sin IA: la imagen real que el medio publicó con el artículo (og:image), con crédito.
// Descarta cualquier imagen con señal de IA (nombre, pie o metadatos), genéricas, repetidas y las muy pequeñas.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { meta } from "./articulo.mjs";
import { decodeEntities } from "./util.mjs";
import { componerCaption, recortarCaption, LIMITES } from "./caption.mjs";

const ANCHO_MINIMO = 600;
const ANCHO_MAXIMO = 1200; // la foto se ve a 940 px: más ancho solo engorda el historial de git

function absoluta(valor, base) {
  try { return new URL(decodeEntities(String(valor || "")).trim(), base).href; } catch { return ""; }
}

function nombreDeArchivo(url) {
  try { return decodeURIComponent(new URL(url).pathname.split("/").pop() || ""); } catch { return ""; }
}

// Pie de la imagen: alt del <img> cuyo src contiene el nombre de archivo, más el <figcaption> de su <figure>.
function pieDe(html, url) {
  const nombre = nombreDeArchivo(url);
  if (!nombre) return "";
  const crudo = (() => { try { return new URL(url).pathname.split("/").pop() || ""; } catch { return ""; } })();
  const figuras = [...html.matchAll(/<figure\b[\s\S]*?<\/figure>/gi)].map((m) => m[0]);
  const imgs = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const conNombre = (tag) => {
    const valores = [];
    // (?<![\w-]): «src» no casa dentro de «data-src»; se revisan todas las apariciones de cada atributo.
    for (const attr of ["src", "data-src", "data-lazy-src", "data-original", "srcset", "data-srcset"]) {
      for (const m of tag.matchAll(new RegExp(`(?<![\\w-])${attr}\\s*=\\s*["']([^"']*)["']`, "gi"))) {
        valores.push(decodeEntities(m[1]));
      }
    }
    return valores.some((v) => {
      let dec = v;
      try { dec = decodeURIComponent(v); } catch { /* se queda el crudo */ }
      return v.includes(nombre) || v.includes(crudo) || dec.includes(nombre) || dec.includes(crudo);
    });
  };
  const partes = [];
  const img = imgs.find(conNombre);
  if (img) {
    const alt = img.match(/\balt\s*=\s*["']([^"']*)["']/i);
    if (alt) partes.push(decodeEntities(alt[1]).trim());
  }
  const figura = figuras.find((f) => (f.match(/<img\b[^>]*>/gi) || []).some(conNombre));
  if (figura) {
    const cap = figura.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i);
    if (cap) partes.push(decodeEntities(cap[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim());
  }
  return partes.filter(Boolean).join(" ");
}

export function candidatasDeArticulo(html, urlArticulo) {
  const texto = String(html || "");
  const salida = [];
  const vistas = new Set();
  for (const [attr, valor] of [["property", "og:image"], ["name", "twitter:image"]]) {
    const crudo = meta(texto, attr, valor);
    const url = crudo ? absoluta(crudo, urlArticulo) : "";
    if (!url || vistas.has(url)) continue;
    vistas.add(url);
    salida.push({ url, pie: pieDe(texto, url) });
  }
  return salida;
}

const NOMBRES_IA = /gemini|ai-generated|generated-image|dall-e|dalle|midjourney|chatgpt|firefly|stable-diffusion/i;
// En el pie, la herramienta como palabra suelta («Foto: DALL-E», «hecha con Gemini»), no dentro de otra («Geminiano»).
const PIE_HERRAMIENTA_IA = /\b(gemini|midjourney|dall-?e|chatgpt|firefly|stable[\s-]diffusion|ai-generated|generated-image)\b/i;
// IPTC DigitalSourceType (XMP o C2PA): trainedAlgorithmicMedia, compositeWithTrainedAlgorithmicMedia, algorithmicMedia.
const METADATOS_IA = /algorithmicmedia/i;
const PIE_IA_MAYUS = /\bIA\b/;
const PIE_IA = /inteligencia artificial|generad[ao]s? (con|por)|ilustraci[oó]n|imagen ilustrativa/i;

export function senalDeIA({ url, pie = "", bytes = null }) {
  const nombre = `${url || ""} ${nombreDeArchivo(url || "")}`;
  const n = nombre.match(NOMBRES_IA);
  if (n) return `nombre o URL con «${n[0]}»`;
  if (bytes) {
    const m = Buffer.from(bytes).toString("latin1").match(METADATOS_IA);
    if (m) return `metadatos de IA («${m[0]}»)`;
  }
  const h = String(pie || "").match(PIE_HERRAMIENTA_IA);
  if (h) return `el pie de foto nombra una herramienta de IA («${h[0]}»)`;
  if (PIE_IA_MAYUS.test(pie) || PIE_IA.test(pie)) return "el pie de foto indica IA o ilustración";
  return null;
}

export function esGenerica(url, fotosUsadas) {
  if (fotosUsadas && fotosUsadas.has(url)) return true;
  return /logo|default|placeholder|share|og-image|fallback/i.test(nombreDeArchivo(url));
}

export async function descargarImagen(url, { fetchImpl = fetch, timeoutMs = 20000, maxBytes = 8_000_000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal, redirect: "follow", headers: { Accept: "image/*" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const tipo = res.headers.get("content-type") || "";
    if (!/^image\//i.test(tipo)) throw new Error(`no es una imagen (${tipo || "sin content-type"})`);
    const largo = Number(res.headers.get("content-length"));
    if (largo > maxBytes) throw new Error(`imagen de ${largo} bytes, pasa de ${maxBytes}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error(`imagen de ${buf.length} bytes, pasa de ${maxBytes}`);
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

export async function obtenerFotoDeNota({
  id, url, imagenRss = null, medio, raiz, dirFotos = "fotos", fotosUsadas = new Set(), fetchText, fetchImpl = fetch, log = null,
}) {
  const descartes = [];
  const descartar = (u, motivo) => { descartes.push({ url: u, motivo }); if (log) log(`foto descartada ${u}: ${motivo}`); };

  let candidatas = [];
  try {
    const html = await fetchText(url, { timeoutMs: 15000, retries: 0, accept: "text/html,application/xhtml+xml" });
    candidatas = candidatasDeArticulo(html, url);
  } catch (e) {
    if (log) log(`foto: no se pudo leer el artículo (${e.message}); solo imagen del RSS`);
  }
  if (imagenRss) {
    const rss = absoluta(imagenRss, url);
    if (rss && !candidatas.some((c) => c.url === rss)) candidatas.push({ url: rss, pie: "" });
  }

  for (const c of candidatas) {
    const previa = senalDeIA({ url: c.url, pie: c.pie });
    if (previa) { descartar(c.url, previa); continue; }
    if (esGenerica(c.url, fotosUsadas)) { descartar(c.url, "imagen genérica o ya usada"); continue; }
    let bytes;
    try { bytes = await descargarImagen(c.url, { fetchImpl }); } catch (e) { descartar(c.url, `descarga fallida: ${e.message}`); continue; }
    const enBytes = senalDeIA({ url: c.url, bytes });
    if (enBytes) { descartar(c.url, enBytes); continue; }
    let info;
    try { info = await sharp(bytes).metadata(); } catch (e) { descartar(c.url, `ilegible: ${e.message}`); continue; }
    if (!["jpeg", "png", "webp"].includes(info.format)) { descartar(c.url, `formato ${info.format}`); continue; }
    if (!info.width || info.width < ANCHO_MINIMO) { descartar(c.url, `ancho ${info.width || 0} px, menos de ${ANCHO_MINIMO}`); continue; }

    const rutaRel = `${dirFotos}/${id}.jpg`;
    const destino = path.join(raiz, dirFotos, `${id}.jpg`);
    try {
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      const salida = await sharp(bytes)
        .rotate()
        .resize({ width: ANCHO_MAXIMO, withoutEnlargement: true })
        .jpeg({ quality: 85 })
        .toFile(destino);
      return { foto: { ruta: rutaRel, origen: c.url, medio, ancho: salida.width, alto: salida.height }, descartes };
    } catch (e) {
      try { fs.rmSync(destino, { force: true }); } catch { /* sin archivo parcial */ }
      descartar(c.url, `no se pudo procesar: ${e.message}`);
    }
  }
  return { foto: null, descartes };
}

// Añade «Foto: <medio>» antes de la línea de hashtags, salvo que el caption ya traiga ese crédito literal.
export function conCreditoFoto(caption, foto) {
  if (!foto || !foto.medio) return caption;
  const credito = `Foto: ${foto.medio}`;
  const texto = String(caption);
  if (texto.includes(credito)) return caption;
  const lineas = texto.split("\n");
  const i = lineas.findIndex((l) => l.startsWith("#"));
  if (i === -1) return `${texto}\n\n${credito}`;
  const antes = lineas.slice(0, i).join("\n").replace(/\s+$/, "");
  const despues = lineas.slice(i).join("\n");
  return antes ? `${antes}\n\n${credito}\n\n${despues}` : `${credito}\n\n${despues}`;
}

// El crédito de la foto con el caption completo (texto, «Fuente», hashtags) dentro del límite de Instagram: si no cabe,
// se recorta el texto (como recortarCaption), nunca el crédito.
export function captionConCredito({ caption, medio, hashtags = [], foto }) {
  const con = (c) => conCreditoFoto(c, foto);
  const total = (c, tags) => componerCaption({ caption: con(c), medio, hashtags: tags }).length;
  if (!foto || !foto.medio || total(caption, hashtags) <= LIMITES.caracteres) return { caption: con(caption), hashtags, recortado: false };
  let reserva = con(caption).length - String(caption).length;
  let r = recortarCaption({ caption, medio, hashtags, reserva });
  for (let i = 0; i < 5 && total(r.caption, r.hashtags) > LIMITES.caracteres; i++) {
    reserva += total(r.caption, r.hashtags) - LIMITES.caracteres;
    r = recortarCaption({ caption, medio, hashtags, reserva });
  }
  return { caption: con(r.caption), hashtags: r.hashtags, recortado: true };
}
