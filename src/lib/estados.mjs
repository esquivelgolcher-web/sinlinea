// Estados de un post, transiciones inmutables y hash de la imagen.
// Módulo isomorfo: sin imports de Node, se usa también en el panel.
export const ESTADOS = ["borrador", "programado", "publicado", "descartado", "error"];
export const VARIANTES = ["negro", "amarillo", "rojo"];
import { PLANTILLAS, plantillaDe, erroresDeDato } from "./plantillas.mjs";
import { erroresDeGlosa, esquemaDeRima } from "./metrica.mjs";

export const CATEGORIAS = [
  "POLÍTICA", "ECONOMÍA", "SOCIEDAD", "SEGURIDAD", "SALUD",
  "EDUCACIÓN", "INVESTIGACIÓN", "DEPORTES", "CULTURA", "INTERNACIONAL", "ÚLTIMA HORA",
];
export const CAMPOS_IMAGEN = ["titular", "bajada", "categoria", "variante"];
// Pasos en los que puede fallar un post: render (imagen), instagram (entrega antigua de un solo destino) y destino
// (multicanal: uno o más destinos fallaron; el detalle vive en post.destinos).
export const PASOS_ERROR = ["render", "instagram", "destino"];
const CAMPOS_EDITABLES = ["titular", "bajada", "caption", "hashtags", "categoria", "variante", "ilustracion", "frase", "plantilla", "dato", "glosa"];

function fnv1a(texto, base) {
  let h = base >>> 0;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function hashTexto(texto) {
  const t = String(texto ?? "");
  return fnv1a(t, 0x811c9dc5) + fnv1a(t, 0x050c5d1f);
}

export function hashImagen(post, version) {
  const il = post.ilustracion;
  const ilus = il && il.usar && il.ruta ? String(il.hashDescripcion || "") : "";
  // Formato frase: la imagen es la frase, su autor y su fuente.
  const frase = post.frase ? JSON.stringify([post.frase.texto, post.frase.autor, post.frase.fuente, post.frase.anio ?? null]) : "";
  // Plantillas dato y titular: la imagen depende de cuál es y de la cifra. La foto (o un post sin el campo) no añade
  // nada, así que ningún post anterior cambia de huella ni se redibuja.
  const plantilla = plantillaDe(post);
  const tarjeta = plantilla === "foto" ? [] : [JSON.stringify([plantilla, plantilla === "dato" ? [post.dato?.cifra ?? "", post.dato?.frase ?? ""] : plantilla === "escrita" ? post.foto?.ruta ?? null : null])];
  // Formato glosa: la imagen son los cuatro versos.
  const glosa = post.glosa ? [JSON.stringify(post.glosa.versos)] : [];
  const texto = [...CAMPOS_IMAGEN.map((c) => String(post[c] ?? "")), ilus, frase, ...tarjeta, ...glosa, String(version)].join("\u0000");
  return fnv1a(texto, 0x811c9dc5) + fnv1a(texto, 0x050c5d1f);
}

const HORA_MS = 3600000;

// ¿Hay que pedir (o volver a pedir) la ilustración a Gemini?
export function necesitaIlustracion(post, ahora) {
  const il = post.ilustracion;
  if (!il || !il.usar) return false;
  if (!String(il.descripcion || "").trim()) return false;
  if (il.ruta && il.hashDescripcion === hashTexto(il.descripcion)) return false;
  if (il.error && ahora.getTime() - Date.parse(il.error.fecha) < HORA_MS) return false;
  return true;
}

// ¿Hay que pedir a Claude la escena (usar=true sin descripción, sin error reciente)?
export function necesitaEscena(post, ahora) {
  const il = post.ilustracion;
  if (!il || !il.usar) return false;
  if (String(il.descripcion || "").trim()) return false;
  if (il.error && ahora.getTime() - Date.parse(il.error.fecha) < HORA_MS) return false;
  return true;
}

export function imagenDesactualizada(post, version = post.imagen?.version) {
  if (!post.imagen || !post.imagen.hash) return true;
  return post.imagen.hash !== hashImagen(post, version ?? 1);
}

function invalida(post, accion) {
  return new Error(`Transición inválida: ${post.estado} → ${accion}`);
}

function con(post, cambios, ahoraIso) {
  return { ...post, ...cambios, actualizado: ahoraIso };
}

export function aprobar(post, isoHora, ahoraIso) {
  if (!["borrador", "programado"].includes(post.estado)) throw invalida(post, "aprobar");
  if (Number.isNaN(Date.parse(isoHora))) throw new Error(`Hora inválida: ${isoHora}`);
  return con(post, { estado: "programado", programado: isoHora, error: null }, ahoraIso);
}

export function descartar(post, ahoraIso) {
  if (!["borrador", "error"].includes(post.estado)) throw invalida(post, "descartar");
  return con(post, { estado: "descartado", programado: null }, ahoraIso);
}

// Freno de noticia vieja (src/lib/autoaprobar.mjs): un automático que no salió a tiempo se descarta, no se publica tarde.
export function vencerAutomatico(post, ahoraIso) {
  if (post.estado !== "programado") throw invalida(post, "vencerAutomatico");
  return con(post, { estado: "descartado", programado: null, descarte: { motivo: "vencido-automatico", fecha: ahoraIso } }, ahoraIso);
}

export function quitarDeCola(post, ahoraIso) {
  if (post.estado !== "programado") throw invalida(post, "quitarDeCola");
  // Acción manual: la marca de aprobación automática (src/lib/autoaprobar.mjs) se quita.
  const { aprobacion: _automatica, ...resto } = post;
  return con(resto, { estado: "borrador", programado: null }, ahoraIso);
}

export function reintentar(post, ahoraIso) {
  if (post.estado !== "error" || !["instagram", "destino"].includes(post.error?.paso)) throw invalida(post, "reintentar");
  return con(post, { estado: post.programado ? "programado" : "borrador", error: null }, ahoraIso);
}

export function marcarPublicado(post, { idMedia, permalink }, ahoraIso) {
  if (post.estado !== "programado") throw invalida(post, "marcarPublicado");
  return con(post, { estado: "publicado", publicacion: { idMedia, permalink, fecha: ahoraIso }, error: null }, ahoraIso);
}

export function marcarError(post, { paso, mensaje }, ahoraIso) {
  if (["publicado", "descartado"].includes(post.estado)) throw invalida(post, "marcarError");
  if (!PASOS_ERROR.includes(paso)) throw new Error(`Paso de error desconocido: ${paso}`);
  return con(post, { estado: "error", error: { paso, mensaje: String(mensaje), fecha: ahoraIso } }, ahoraIso);
}

export function renderOk(post, imagen, ahoraIso) {
  const cambios = { imagen };
  if (post.estado === "error" && post.error?.paso === "render") {
    cambios.estado = post.programado ? "programado" : "borrador";
    cambios.error = null;
  }
  return con(post, cambios, ahoraIso);
}

export function editarTexto(post, cambios, ahoraIso) {
  if (!["borrador", "programado", "error"].includes(post.estado)) throw invalida(post, "editarTexto");
  for (const k of Object.keys(cambios)) {
    if (!CAMPOS_EDITABLES.includes(k)) throw new Error(`Campo no editable: ${k}`);
  }
  if (cambios.categoria !== undefined && !CATEGORIAS.includes(cambios.categoria)) throw new Error(`Categoría inválida: ${cambios.categoria}`);
  if (cambios.variante !== undefined && !VARIANTES.includes(cambios.variante)) throw new Error(`Variante inválida: ${cambios.variante}`);
  if (cambios.hashtags !== undefined && !Array.isArray(cambios.hashtags)) throw new Error("hashtags debe ser una lista");
  if (cambios.frase !== undefined) {
    const f = cambios.frase;
    if (!post.frase) throw new Error("Solo una pieza en formato frase tiene frase");
    if (!f || typeof f !== "object") throw new Error("frase debe ser un objeto con texto, autor, fuente y anio");
    if (f.texto !== undefined && (typeof f.texto !== "string" || !f.texto.trim() || f.texto.trim().length > 320)) throw new Error("frase.texto es obligatorio y admite hasta 320 caracteres");
    for (const k of ["autor", "fuente"]) if (f[k] !== undefined && typeof f[k] !== "string") throw new Error(`frase.${k} debe ser texto`);
    if (f.anio !== undefined && f.anio !== null && !Number.isInteger(f.anio)) throw new Error("frase.anio debe ser un año (entero) o null");
    cambios = { ...cambios, frase: { ...post.frase, ...Object.fromEntries(Object.entries(f).filter(([k]) => ["texto", "autor", "fuente", "anio"].includes(k))) } };
    if (cambios.frase.texto) cambios.frase.texto = cambios.frase.texto.trim();
  }
  if (cambios.glosa !== undefined) {
    if (!post.glosa) throw new Error("Solo una pieza en formato glosa tiene glosa");
    const g = cambios.glosa;
    if (!g || typeof g !== "object" || !Array.isArray(g.versos)) throw new Error("glosa debe ser un objeto con versos");
    const versos = g.versos.map((v) => String(v).trim());
    const e = erroresDeGlosa(versos);
    if (e.length) throw new Error(e[0]);
    cambios = { ...cambios, glosa: { ...post.glosa, versos, esquema: esquemaDeRima(versos) } };
  }
  if (cambios.plantilla !== undefined && !PLANTILLAS.includes(cambios.plantilla)) throw new Error(`Plantilla desconocida: ${cambios.plantilla}`);
  if (cambios.dato !== undefined && cambios.dato !== null) {
    const e = erroresDeDato(cambios.dato);
    if (e.length) throw new Error(e[0]);
    cambios = { ...cambios, dato: { cifra: cambios.dato.cifra.trim(), frase: cambios.dato.frase.trim() } };
  }
  if ((cambios.plantilla ?? post.plantilla) === "dato") {
    const e = erroresDeDato(cambios.dato !== undefined ? cambios.dato : post.dato);
    if (e.length) throw new Error(e[0]);
  }
  if (cambios.ilustracion !== undefined && cambios.ilustracion !== null) {
    const il = cambios.ilustracion;
    if (!il || typeof il !== "object" || typeof il.descripcion !== "string" || typeof il.usar !== "boolean") {
      throw new Error("ilustracion debe tener descripcion (texto) y usar (true/false)");
    }
  }
  return con(post, cambios, ahoraIso);
}
