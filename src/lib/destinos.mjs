// Destinos de una pieza (multicanal, F1): cada red lleva su texto aprobado, su estado y el registro de sus intentos.
// Módulo isomorfo: sin imports de Node, se usa también en el panel. Reglas del diseño (docs/superpowers/specs/
// 2026-09-09-multicanal-design.md, §3.2, §3.3, §4): apagar no es omitir; un publicado es definitivo; un incierto se
// conserva hasta tener evidencia o una decisión manual; lo aprobado (texto e imagen) no cambia en silencio.
import { hashTexto } from "./estados.mjs";

// Redes operativas: Instagram, Facebook (F1) y Threads (F2). X está en el diseño pero fuera: el validador no la acepta.
export const REDES = ["instagram", "facebook", "threads"];
export const NOMBRES_RED = Object.freeze({ instagram: "Instagram", facebook: "Facebook", threads: "Threads", x: "X" });
export const ESTADOS_DESTINO = ["pendiente", "publicado", "error", "incierto", "omitido"];
// Fases de un intento: reservado (persistido antes de enviar), contenedor (id intermedio guardado), enviando (justo antes
// de la llamada que publica). Agenda en Blotato (docs/superpowers/specs/2026-12-11-blotato-agenda-design.md): agendando
// (persistido antes de agendar) y agendado (Blotato lo publicará a su hora; el destino sigue pendiente).
export const FASES_AGENDA = ["agendando", "agendado"];
export const FASES_INTENTO = ["reservado", "contenedor", "enviando", ...FASES_AGENDA];
export const esAgenda = (intento) => Boolean(intento && FASES_AGENDA.includes(intento.fase));

// Márgenes de la agenda (los usa también PUBLICAR): a menos de MARGEN_AGENDA_MS de su hora ya no se cancela (Blotato pudo
// empezar a publicarla); pasado PLAZO_CONFIRMAR_AGENDA_MS desde la hora sin evidencia, el agendado queda incierto.
export const MARGEN_AGENDA_MS = 2 * 60 * 1000;
export const PLAZO_CONFIRMAR_AGENDA_MS = 2 * 60 * 60 * 1000;

// Un intento de agenda pudo salir ya si su hora llegó o falta menos del margen (sin hora legible, también: nunca dos veces).
export function agendaPudoSalir(intento, ahoraIso) {
  if (!esAgenda(intento)) return false;
  const h = Date.parse(intento.hora);
  return Number.isNaN(h) || Date.parse(ahoraIso) >= h - MARGEN_AGENDA_MS;
}
function horaCorta(hora) {
  const t = Date.parse(hora);
  if (Number.isNaN(t)) return "una hora desconocida";
  try { return `las ${new Date(t).toLocaleTimeString("es-PA", { timeZone: "America/Panama", hour: "2-digit", minute: "2-digit", hour12: false })} (hora de Panamá)`; }
  catch { return new Date(t).toISOString(); }
}
const errorPudoSalir = (intento, extra = "") =>
  new Error(`Instagram está agendado en Blotato para ${horaCorta(intento?.hora)}: pudo salir ya; espera a que se confirme${extra}`);
// Instagram incierto y pasado el plazo de confirmación: ya no hay nada que esperar; decide el operador.
const errorDecidirIncierto = (intento) =>
  new Error(`Instagram está incierto (agendado en Blotato para ${horaCorta(intento?.hora)}, sin confirmación pasadas 2 h): decide primero el incierto de Instagram`);

// Una acción del operador que quita un intento agendado (o que pudo agendarse) de su destino lo guarda aquí: Blotato lo
// publicaría igual a su hora. PUBLICAR cancela la agenda y quita la entrada; si no puede (ya pasó la hora), anota el
// resultado (`resultado`) y la entrada se conserva como constancia. Si a la agenda le faltan menos de 2 min (o ya pasó su
// hora) no se puede retirar: pudo salir ya y hay que esperar a que PUBLICAR lo confirme.
// `estado`: el del destino que tenía el intento (con un incierto pasado el plazo, el mensaje pide decidirlo).
function retirarAgenda(post, intento, ahoraIso, estado = "pendiente") {
  if (!esAgenda(intento)) return post;
  if (agendaPudoSalir(intento, ahoraIso)) {
    if (estado === "incierto" && Date.parse(ahoraIso) >= Date.parse(intento.hora) + PLAZO_CONFIRMAR_AGENDA_MS) throw errorDecidirIncierto(intento);
    throw errorPudoSalir(intento);
  }
  return { ...post, agendasRetiradas: [...(post.agendasRetiradas || []), { ...clon(intento), retirada: ahoraIso }] };
}
// Una agenda retirada bloquea el envío y la agenda de Instagram de su pieza mientras: no tenga resultado (PUBLICAR aún no
// la canceló ni la comprobó), su resultado sea «publicado» sin aplicar al destino, o sea «incierto» sin decisión del
// operador (decidirIncierto). Nunca dos veces.
export const agendaRetiradaBloquea = (a) => Boolean(a) && (!a.resultado
  || (a.resultado.estado === "publicado" && !a.resultado.aplicado)
  || (a.resultado.estado === "incierto" && !a.resultado.decidido));
export const agendasPendientes = (post) => (Array.isArray(post?.agendasRetiradas) ? post.agendasRetiradas.filter(agendaRetiradaBloquea) : []);
// Las que PUBLICAR todavía debe cancelar o comprobar en Blotato.
export const agendasSinResolver = (post) => (Array.isArray(post?.agendasRetiradas) ? post.agendasRetiradas.filter((a) => a && !a.resultado) : []);
export const DECISIONES_INCIERTO = ["publicado", "pendiente", "omitido"];
export const ID_MANUAL = "manual";

const clon = (v) => (v === null || v === undefined ? v : JSON.parse(JSON.stringify(v)));
const nombreRed = (red) => NOMBRES_RED[red] || red;

function exigirRed(red) {
  if (!REDES.includes(red)) throw new Error(`Red desconocida: ${red} (se admiten ${REDES.join(", ")})`);
}

// Hash de la pieza común en el momento de aprobar: si cambia después, la versión aprobada no cambia sola.
export function hashPieza(post) {
  return hashTexto([post.titular, post.bajada, post.caption, (post.hashtags || []).join(" "), post.fuente?.url].map((v) => String(v ?? "")).join("\u0000"));
}

// `imagenSha`: huella (sha de blob git) del archivo JPEG aprobado; null si aún no existía. Es lo que vincula el destino a
// un archivo estable: el publicador descarga la imagen de la URL pública y solo envía si la huella coincide.
// `imagenesSha`: en un carrusel, la huella de cada diapositiva en su orden (la primera es también `imagenSha`).
export function destinoNuevo(texto, { hashPiezaAprobada, imagenHash, imagenSha = null, imagenesSha = undefined, fecha }) {
  return {
    texto, aprobado: { fecha, hashPieza: hashPiezaAprobada, imagenHash: imagenHash ?? null, imagenSha: imagenSha ?? null, ...(Array.isArray(imagenesSha) ? { imagenesSha: [...imagenesSha] } : {}) },
    estado: "pendiente", publicacion: null, error: null, intento: null, omitido: null, espera: null,
  };
}

// Carrusel publicable: formato carrusel con sus diapositivas renderizadas (entre 2 y 10, límite común del sistema).
export const LIMITES_CARRUSEL = Object.freeze({ min: 2, max: 10 });
export function esCarrusel(post) {
  const n = post?.formato === "carrusel" ? (post.carrusel?.imagenes || []).length : 0;
  return n >= LIMITES_CARRUSEL.min && n <= LIMITES_CARRUSEL.max;
}
// Límites de carrusel por red según la documentación oficial (consultada el 2026-09-10):
// - Instagram (Content Publishing): «Carousels are limited to 10 images, videos, or a mix of the two»; `children` admite
//   «up to 10 container IDs»; «JPEG is the only image format supported»; todas las imágenes se recortan según la primera.
//   El mínimo de 2 es del sistema: un carrusel de una sola imagen es un post.
// - Threads (Overview → Carousel Posts): «a maximum of 20 children and a minimum of 2 children»; JPEG y PNG, 8 MB.
// - Facebook: la publicación con varias fotos en una entrada no está validada con la API real → no es destino de carruseles
//   (sigue publicando imágenes individuales).
export const CARRUSEL_POR_RED = Object.freeze({
  instagram: Object.freeze({ min: 2, max: 10, formatos: Object.freeze(["jpg"]), doc: "https://developers.facebook.com/docs/instagram-platform/content-publishing" }),
  threads: Object.freeze({ min: 2, max: 20, formatos: Object.freeze(["jpg", "png"]), doc: "https://developers.facebook.com/docs/threads/overview" }),
  facebook: null,
});
export const REDES_CARRUSEL = Object.freeze(REDES.filter((r) => CARRUSEL_POR_RED[r]));
export const MOTIVO_CARRUSEL_NO_ADMITIDO = Object.freeze({
  facebook: "Facebook: la publicación de carruseles (varias fotos en una entrada) está pendiente de validación real; en Facebook solo se publican imágenes individuales.",
});
// ¿Puede publicarse esta pieza en `red`? Un post siempre; un carrusel solo si la red lo admite, tiene todas sus diapositivas
// renderizadas dentro de los límites de la red y del sistema, y los archivos son de un formato que la red acepta.
export function validarCarruselPara(post, red) {
  if (post?.formato !== "carrusel") return { ok: true, motivo: null };
  const limites = CARRUSEL_POR_RED[red];
  if (!limites) return { ok: false, motivo: MOTIVO_CARRUSEL_NO_ADMITIDO[red] || `${nombreRed(red)}: no admite carruseles.` };
  const previstas = (post.carrusel?.diapositivas || []).length;
  const imagenes = [...(post.carrusel?.imagenes || [])].sort((a, b) => a.numero - b.numero);
  if (!previstas || imagenes.length !== previstas) return { ok: false, motivo: `El carrusel tiene ${previstas} diapositivas previstas y ${imagenes.length} renderizadas: espera al render antes de aprobar.` };
  if (previstas < limites.min || previstas > limites.max) return { ok: false, motivo: `El carrusel tiene ${previstas} diapositivas y ${nombreRed(red)} admite entre ${limites.min} y ${limites.max} (${limites.doc}).` };
  if (previstas < LIMITES_CARRUSEL.min || previstas > LIMITES_CARRUSEL.max) return { ok: false, motivo: `El carrusel tiene ${previstas} diapositivas y el máximo del sistema es ${LIMITES_CARRUSEL.max} (mínimo ${LIMITES_CARRUSEL.min}).` };
  const noAdmitido = imagenes.find((i) => !limites.formatos.includes(String(i.ruta || i.url || "").toLowerCase().split(".").pop()));
  if (noAdmitido) return { ok: false, motivo: `La diapositiva ${noAdmitido.numero} no es ${limites.formatos.map((f) => f.toUpperCase().replace("JPG", "JPEG")).join("/")} (${noAdmitido.ruta || noAdmitido.url}); ${nombreRed(red)} solo admite ${limites.formatos.map((f) => f.toUpperCase().replace("JPG", "JPEG")).join(" y ")} (${limites.doc}).` };
  return { ok: true, motivo: null };
}

// Imágenes que se publican, en orden: las diapositivas del carrusel o la única imagen del post.
export function imagenesDe(post) {
  if (esCarrusel(post)) return [...post.carrusel.imagenes].sort((a, b) => a.numero - b.numero);
  return post?.imagen ? [{ numero: 1, ruta: post.imagen.ruta, url: post.imagen.url, hash: post.imagen.hash }] : [];
}

const listasIguales = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);

// Destinos de un post. Los posts anteriores al multicanal no tienen `destinos`: se deriva el de Instagram de
// publicacion/error/estado sin reescribir el archivo (texto null = se compone al publicar, como hasta ahora).
export function destinosDe(post) {
  if (post.destinos && typeof post.destinos === "object") return clon(post.destinos);
  if (!["programado", "publicado", "error"].includes(post.estado)) return {};
  const errorIg = post.estado === "error" && post.error?.paso === "instagram";
  if (post.estado === "error" && !errorIg) return {}; // error de render: todavía no hay entrega en marcha
  return {
    instagram: {
      texto: null, aprobado: null,
      estado: post.estado === "publicado" ? "publicado" : (errorIg ? "error" : "pendiente"),
      publicacion: post.publicacion ? { id: String(post.publicacion.idMedia), idPublicacion: null, permalink: post.publicacion.permalink, fecha: post.publicacion.fecha } : null,
      error: errorIg ? { mensaje: post.error.mensaje, fecha: post.error.fecha, intentos: 1 } : null,
      intento: null, omitido: null,
    },
  };
}

const activos = (destinos) => Object.entries(destinos).filter(([, d]) => d.estado !== "omitido");

// Estado general de la pieza a partir de sus destinos no omitidos (null si no hay ninguno).
export function estadoGeneral(destinos) {
  const lista = activos(destinos || {}).map(([, d]) => d.estado);
  if (!lista.length) return null;
  if (lista.some((e) => e === "pendiente" || e === "incierto")) return "programado";
  if (lista.some((e) => e === "error")) return "error";
  return "publicado";
}

export function resumenDestinos(destinos) {
  const r = { publicados: 0, pendientes: 0, errores: 0, inciertos: 0, omitidos: 0 };
  for (const d of Object.values(destinos || {})) {
    if (d.estado === "publicado") r.publicados++;
    else if (d.estado === "pendiente") r.pendientes++;
    else if (d.estado === "error") r.errores++;
    else if (d.estado === "incierto") r.inciertos++;
    else if (d.estado === "omitido") r.omitidos++;
  }
  return r;
}

// Refleja los destinos en los campos de siempre (estado, publicacion, error) para que panel, métricas y archivo actuales
// sigan funcionando: publicacion = destino Instagram; error = resumen de los destinos fallidos (paso "destino").
export function sincronizarLegado(post, ahoraIso = post.actualizado) {
  const destinos = post.destinos;
  if (!destinos || typeof destinos !== "object") return post;
  const general = estadoGeneral(destinos);
  if (!general) return post;
  const ig = destinos.instagram;
  const publicacion = ig?.estado === "publicado" && ig.publicacion
    ? { idMedia: ig.publicacion.id, permalink: ig.publicacion.permalink, fecha: ig.publicacion.fecha }
    : null;
  let error = null;
  if (general === "error") {
    const fallidos = activos(destinos).filter(([, d]) => d.estado === "error");
    const fecha = fallidos.map(([, d]) => d.error?.fecha).filter(Boolean).sort().pop() || ahoraIso;
    // Una pieza que solo va a Instagram conserva el error de siempre (paso "instagram"); con varios destinos, "destino".
    error = activos(destinos).length === 1 && fallidos[0]?.[0] === "instagram"
      ? { paso: "instagram", mensaje: fallidos[0][1].error?.mensaje || "error", fecha }
      : { paso: "destino", mensaje: fallidos.map(([red, d]) => `${nombreRed(red)}: ${d.error?.mensaje || "error"}`).join(" · "), fecha };
  }
  return { ...post, estado: general, publicacion, error, actualizado: ahoraIso };
}

function conDestino(post, red, destino, ahoraIso) {
  return sincronizarLegado({ ...post, destinos: { ...destinosDe(post), [red]: destino }, actualizado: ahoraIso }, ahoraIso);
}

function destinoDe(post, red) {
  exigirRed(red);
  const d = destinosDe(post)[red];
  if (!d) throw new Error(`El post no tiene el destino ${nombreRed(red)}`);
  return d;
}

// Aprobar (o volver a programar) la pieza con sus destinos: guarda por destino el texto revisado y los hashes de la pieza y
// de la imagen aprobadas. Los destinos publicados u omitidos se conservan tal cual; un pendiente que ya no se selecciona
// se quita (aún no había salido). `versiones`: { red: texto } de los destinos seleccionados.
export function aprobarDestinos(post, isoHora, { versiones = {}, imagenHash = post.imagen?.hash ?? null, imagenSha = null, imagenesSha = undefined } = {}, ahoraIso) {
  const anteriores = destinosDe(post);
  const cerrados = Object.values(anteriores).filter((d) => ["publicado", "omitido"].includes(d.estado)).length;
  // Una pieza ya publicada admite destinos nuevos (p. ej. Threads después de Instagram): lo publicado no se toca.
  if (!["borrador", "programado", "error"].includes(post.estado) && !(post.estado === "publicado" && cerrados)) throw new Error(`Transición inválida: ${post.estado} → aprobar`);
  if (Number.isNaN(Date.parse(isoHora))) throw new Error(`Hora inválida: ${isoHora}`);
  for (const red of Object.keys(versiones)) exigirRed(red);
  // Un carrusel solo se aprueba para las redes que lo admiten y con sus diapositivas renderizadas dentro de los límites.
  for (const red of Object.keys(versiones)) { const v = validarCarruselPara(post, red); if (!v.ok) throw new Error(v.motivo); }
  const destinos = {};
  const hp = hashPieza(post);
  for (const [red, d] of Object.entries(anteriores)) if (["publicado", "omitido"].includes(d.estado)) destinos[red] = d;
  for (const [red, texto] of Object.entries(versiones)) {
    if (destinos[red]) continue; // publicado u omitido: no se vuelve a aprobar
    if (typeof texto !== "string" || !texto.trim()) throw new Error(`La versión para ${nombreRed(red)} está vacía`);
    destinos[red] = destinoNuevo(texto, { hashPiezaAprobada: hp, imagenHash, imagenSha, imagenesSha, fecha: ahoraIso });
  }
  if (!activos(destinos).length) throw new Error("Hace falta al menos un destino para aprobar la pieza");
  if (post.estado === "publicado" && !Object.values(destinos).some((d) => d.estado === "pendiente")) throw new Error("La pieza ya está publicada y no se añadió ningún destino nuevo");
  // Aprobar o cambiar la hora a mano: deja de ser una aprobación automática (src/lib/autoaprobar.mjs).
  const { aprobacion: _automatica, ...sinMarca } = post;
  // Un agendado en Blotato sigue en su destino si se vuelve a aprobar (PUBLICAR compara su hora y su huella con lo nuevo y,
  // si cambió, cancela y agenda otra vez); si el destino ya no se selecciona, o era incierto, se retira (PUBLICAR lo cancela).
  let conAgendas = sinMarca;
  for (const [red, d] of Object.entries(anteriores)) {
    if (!esAgenda(d.intento)) continue;
    if (d.estado === "pendiente" && d.intento.fase === "agendado" && destinos[red]?.estado === "pendiente") destinos[red] = { ...destinos[red], intento: d.intento };
    else conAgendas = retirarAgenda(conAgendas, d.intento, ahoraIso, d.estado);
  }
  return sincronizarLegado({ ...conAgendas, estado: "programado", programado: isoHora, error: null, destinos, actualizado: ahoraIso }, ahoraIso);
}

// «Quitar de la cola» con destinos: retira solo las entregas pendientes. Una incierta pudo salir y hay que decidirla antes.
// Si queda algo publicado u omitido, la pieza vuelve a publicado (o error) con esas entregas intactas; si no queda nada,
// vuelve a borrador sin destinos (como la acción de siempre).
export function quitarDeColaDestinos(post, ahoraIso) {
  if (post.estado !== "programado") throw new Error(`La pieza no está en la cola (estado ${post.estado})`);
  const destinos = destinosDe(post);
  const incierta = Object.entries(destinos).find(([, d]) => d.estado === "incierto");
  if (incierta) throw new Error(`La entrega en ${nombreRed(incierta[0])} está incierta: decídela antes de quitar la pieza de la cola`);
  const restantes = Object.fromEntries(Object.entries(destinos).filter(([, d]) => d.estado !== "pendiente"));
  // Acción manual: la marca de aprobación automática (src/lib/autoaprobar.mjs) se quita. Un pendiente agendado en Blotato
  // se retira: PUBLICAR cancela su agenda.
  let { aprobacion: _automatica, ...sinMarca } = post;
  for (const d of Object.values(destinos)) if (d.estado === "pendiente") sinMarca = retirarAgenda(sinMarca, d.intento, ahoraIso);
  if (!Object.keys(restantes).length) {
    const { destinos: _sinDestinos, ...resto } = sinMarca;
    return { ...resto, estado: "borrador", programado: null, actualizado: ahoraIso };
  }
  return sincronizarLegado({ ...sinMarca, destinos: restantes, actualizado: ahoraIso }, ahoraIso);
}

// Omitir es una decisión explícita del operador; nunca se omite el último destino que queda (para eso está "Quitar de la cola").
export function omitirDestino(post, red, ahoraIso, { por = "operador" } = {}) {
  const d = destinoDe(post, red);
  if (d.estado === "publicado") throw new Error(`${nombreRed(red)} ya está publicado: no se puede omitir`);
  if (d.estado === "omitido") return post;
  const restantes = activos(destinosDe(post)).filter(([r]) => r !== red);
  if (!restantes.length) throw new Error(`${nombreRed(red)} es el último destino de la pieza: usa "Quitar de la cola" en su lugar`);
  return conDestino(retirarAgenda(post, d.intento, ahoraIso, d.estado), red, { ...d, estado: "omitido", omitido: { fecha: ahoraIso, por }, intento: null }, ahoraIso);
}

// Reintentar solo los destinos en error; publicados, omitidos e inciertos no cambian.
export function reintentarDestinos(post, ahoraIso) {
  const destinos = destinosDe(post);
  const fallidos = Object.entries(destinos).filter(([, d]) => d.estado === "error");
  if (!fallidos.length) throw new Error("No hay nada que reintentar: ningún destino está en error");
  for (const [red, d] of fallidos) {
    destinos[red] = { ...d, estado: "pendiente", error: null, intento: null, intentosPrevios: (d.intentosPrevios || 0) + (d.error?.intentos || 1) };
  }
  return sincronizarLegado({ ...post, destinos, error: null, estado: post.programado ? "programado" : "borrador", actualizado: ahoraIso }, ahoraIso);
}

// Registro persistente del intento (se guarda y se sube ANTES de enviar). `n` = número de intento.
export function reservarDestino(post, red, { n = 1 } = {}, ahoraIso) {
  const d = destinoDe(post, red);
  if (!["pendiente", "incierto"].includes(d.estado)) throw new Error(`No se puede reservar ${nombreRed(red)} en estado ${d.estado}`);
  return conDestino(post, red, { ...d, estado: "pendiente", espera: null, intento: { n, fase: "reservado", inicio: ahoraIso, actualizado: ahoraIso, contenedorId: null } }, ahoraIso);
}

// Espera explicada de un destino pendiente (p. ej. la imagen cambió tras aprobar): `espera` = { motivo } o null para levantarla.
export function marcarEspera(post, red, espera, ahoraIso) {
  const d = destinoDe(post, red);
  if (!["pendiente", "incierto"].includes(d.estado)) throw new Error(`${nombreRed(red)} está ${d.estado}: no admite espera`);
  return conDestino(post, red, { ...d, espera: espera ? { motivo: String(espera.motivo), fecha: ahoraIso } : null }, ahoraIso);
}

// `hijos`: contenedores hijos de un carrusel (o fotos sin publicar en Facebook), en orden; se conservan al fijar el padre.
export function avanzarIntento(post, red, { fase, contenedorId = null, hijos = null } = {}, ahoraIso) {
  const d = destinoDe(post, red);
  if (!FASES_INTENTO.includes(fase)) throw new Error(`Fase de intento desconocida: ${fase}`);
  if (!d.intento) throw new Error(`${nombreRed(red)} no tiene un intento reservado`);
  const h = Array.isArray(hijos) ? [...hijos] : (d.intento.hijos ?? undefined);
  return conDestino(post, red, { ...d, intento: { ...d.intento, fase, contenedorId: contenedorId ?? d.intento.contenedorId ?? null, ...(h ? { hijos: h } : {}), actualizado: ahoraIso } }, ahoraIso);
}

export function marcarDestinoPublicado(post, red, { id, idPublicacion = null, permalink = "" }, ahoraIso) {
  const d = destinoDe(post, red);
  if (d.estado === "omitido") throw new Error(`${nombreRed(red)} está omitido`);
  return conDestino(post, red, { ...d, estado: "publicado", publicacion: { id: String(id), idPublicacion: idPublicacion === null ? null : String(idPublicacion), permalink: String(permalink || ""), fecha: ahoraIso }, error: null, intento: null, espera: null }, ahoraIso);
}

export function marcarDestinoError(post, red, { mensaje }, ahoraIso) {
  const d = destinoDe(post, red);
  if (["publicado", "omitido"].includes(d.estado)) throw new Error(`${nombreRed(red)} está ${d.estado}: no admite error`);
  const intentos = (d.error?.intentos || 0) + 1;
  // El intento fallido se recuerda: sus contenedores (o fotos sin publicar) se reutilizan al reintentar, sin recrearlos.
  return conDestino(post, red, { ...d, estado: "error", error: { mensaje: String(mensaje), fecha: ahoraIso, intentos }, intento: null, ...(d.intento ? { ultimoIntento: d.intento } : {}) }, ahoraIso);
}

// Incierto: hubo reserva o pasos intermedios y no hay resultado claro. Se conserva el intento (es la evidencia).
export function marcarDestinoIncierto(post, red, { motivo }, ahoraIso) {
  const d = destinoDe(post, red);
  if (["publicado", "omitido"].includes(d.estado)) throw new Error(`${nombreRed(red)} está ${d.estado}: no admite incierto`);
  const intento = { ...(d.intento || { n: 1, fase: "reservado", inicio: ahoraIso, contenedorId: null }), actualizado: ahoraIso, incierto: { motivo: String(motivo), fecha: ahoraIso } };
  return conDestino(post, red, { ...d, estado: "incierto", intento }, ahoraIso);
}

// Decisión manual sobre un incierto: publicado (con el enlace que el operador ve en la red), pendiente (confirma que no
// salió; se recuerda el último intento para reconciliar antes de crear nada nuevo) u omitido.
export function decidirIncierto(post, red, decision, datos = {}, ahoraIso) {
  const d = destinoDe(post, red);
  if (d.estado !== "incierto") throw new Error(`${nombreRed(red)} no está en estado incierto`);
  if (!DECISIONES_INCIERTO.includes(decision)) throw new Error(`Decisión desconocida: ${decision} (${DECISIONES_INCIERTO.join(", ")})`);
  // La decisión del operador resuelve también las agendas retiradas inciertas de esta pieza (dejan de bloquear Instagram).
  const decididas = conAgendasDecididas(post, decision, ahoraIso);
  if (decision === "publicado") return marcarDestinoPublicado(decididas, red, { id: datos.id || ID_MANUAL, idPublicacion: datos.idPublicacion ?? null, permalink: datos.permalink || "" }, ahoraIso);
  // Un agendado incierto: desde 2 min antes de su hora hasta que pasa el plazo de confirmación (2 h) pudo salir y PUBLICAR
  // aún lo busca; volverlo a pendiente u omitirlo ahí podría publicarlo dos veces. Antes, se retira (PUBLICAR cancela la
  // agenda antes de volver a enviar o agendar nada); después, decide el operador.
  if (esAgenda(d.intento)) {
    const h = Date.parse(d.intento.hora);
    if (agendaPudoSalir(d.intento, ahoraIso) && !(Date.parse(ahoraIso) >= h + PLAZO_CONFIRMAR_AGENDA_MS)) throw errorPudoSalir(d.intento, " (o marca que ya salió)");
  }
  const base = esAgenda(d.intento) && !agendaPudoSalir(d.intento, ahoraIso) ? retirarAgenda(decididas, d.intento, ahoraIso) : decididas;
  if (decision === "omitido") return conDestino(base, red, { ...d, estado: "omitido", omitido: { fecha: ahoraIso, por: datos.por || "operador" }, intento: null, ultimoIntento: d.intento }, ahoraIso);
  return conDestino(base, red, { ...d, estado: "pendiente", intento: null, ultimoIntento: d.intento }, ahoraIso);
}

function conAgendasDecididas(post, decision, ahoraIso) {
  if (!Array.isArray(post.agendasRetiradas) || !post.agendasRetiradas.some((a) => a?.resultado?.estado === "incierto" && !a.resultado.decidido)) return post;
  const agendasRetiradas = post.agendasRetiradas.map((a) => (a?.resultado?.estado === "incierto" && !a.resultado.decidido
    ? { ...a, resultado: { ...a.resultado, decidido: { decision, fecha: ahoraIso } } } : a));
  return { ...post, agendasRetiradas };
}

// Resultado de una agenda retirada que PUBLICAR no pudo cancelar: la verdad manda sobre lo que el operador hizo después.
// «publicado»: el destino Instagram pasa a publicado con su enlace, sea cual sea su estado (pendiente, omitido, en error o
// sin destino porque la pieza volvió a borrador); la pieza queda publicada si no le quedan otros destinos pendientes.
// «incierto»: el destino Instagram pasa a incierto con el intento retirado como evidencia (decide el operador). Un
// publicado no se toca. La pieza sin hora toma la de la agenda.
export function aplicarResultadoAgenda(post, entrada, { estado, url = "", motivo = "" }, ahoraIso) {
  if (!["publicado", "incierto"].includes(estado)) throw new Error(`Resultado de agenda desconocido: ${estado}`);
  const destinos = destinosDe(post);
  const d = destinos.instagram;
  if (d?.estado === "publicado") return post;
  const previo = d || { texto: null, aprobado: null, estado: "pendiente", publicacion: null, error: null, intento: null, omitido: null, espera: null };
  const { retirada: _retirada, resultado: _resultado, ...intento } = clon(entrada);
  const nuevo = estado === "publicado"
    ? { ...previo, estado: "publicado", publicacion: { id: String(entrada.contenedorId || "blotato"), idPublicacion: null, permalink: String(url || ""), fecha: ahoraIso }, error: null, intento: null, espera: null, omitido: null }
    : { ...previo, estado: "incierto", error: null, espera: null, omitido: null, intento: { ...intento, actualizado: ahoraIso, incierto: { motivo: String(motivo), fecha: ahoraIso } } };
  return sincronizarLegado({ ...post, programado: post.programado || entrada.hora, destinos: { ...destinos, instagram: nuevo }, actualizado: ahoraIso }, ahoraIso);
}

// Lo aprobado no cambia solo: se detecta y el operador decide.
export function piezaCambiada(post, red) {
  const d = destinosDe(post)[red];
  return Boolean(d?.aprobado?.hashPieza) && d.aprobado.hashPieza !== hashPieza(post);
}
// ¿La imagen que se publicaría ya no es la aprobada? Con `imagenSha` (huella del archivo servido) se compara el archivo;
// una imagen ya renderizada sin huella aprobada exige aprobarla; sin huella disponible se compara la receta (aviso del panel).
export function imagenCambiada(post, red, { imagenSha, imagenesSha } = {}) {
  const d = destinosDe(post)[red];
  if (!d?.aprobado) return false;
  // Carrusel: cambia si cambia cualquier diapositiva, su orden o su número.
  if (Array.isArray(imagenesSha) && Array.isArray(d.aprobado.imagenesSha)) return !listasIguales(d.aprobado.imagenesSha, imagenesSha);
  // Sin huellas a mano (el panel al pintar): un carrusel necesita una huella aprobada por diapositiva, en su orden.
  if (post?.formato === "carrusel") {
    const lista = d.aprobado.imagenesSha;
    if (!Array.isArray(lista) || lista.length !== imagenesDe(post).length || lista.some((s) => !s)) return true;
  }
  if (imagenSha && d.aprobado.imagenSha) return d.aprobado.imagenSha !== imagenSha;
  if (post.imagen && !d.aprobado.imagenSha) return true;
  return Boolean(d.aprobado.imagenHash) && d.aprobado.imagenHash !== (post.imagen?.hash ?? null);
}
export function actualizarVersion(post, red, texto, ahoraIso) {
  const d = destinoDe(post, red);
  if (["publicado", "omitido"].includes(d.estado)) throw new Error(`${nombreRed(red)} está ${d.estado}: su versión ya no se cambia`);
  if (typeof texto !== "string" || !texto.trim()) throw new Error(`La versión para ${nombreRed(red)} está vacía`);
  return conDestino(post, red, { ...d, texto, aprobado: { ...(d.aprobado || {}), fecha: ahoraIso, hashPieza: hashPieza(post), imagenHash: d.aprobado?.imagenHash ?? post.imagen?.hash ?? null } }, ahoraIso);
}
// Aceptar la imagen actual (receta y huella del archivo) para todos los destinos que aún no salieron; levanta su espera.
export function aprobarImagenActual(post, ahoraIso, { imagenSha = null, imagenesSha = undefined } = {}) {
  const destinos = destinosDe(post);
  const imagenHash = post.imagen?.hash ?? null;
  for (const [red, d] of Object.entries(destinos)) {
    if (["publicado", "omitido"].includes(d.estado) || !d.aprobado) continue;
    const { imagenesSha: anteriores, ...resto } = d.aprobado;
    destinos[red] = { ...d, aprobado: { ...resto, imagenHash, imagenSha: imagenSha ?? null, ...(Array.isArray(imagenesSha) ? { imagenesSha: [...imagenesSha] } : {}), fecha: ahoraIso }, espera: null };
  }
  return sincronizarLegado({ ...post, destinos, actualizado: ahoraIso }, ahoraIso);
}

// Validación (la llama validarPost).
function exigir(cond, msg) { if (!cond) throw new Error(`Post inválido: ${msg}`); }
const fechaOk = (v) => typeof v === "string" && !Number.isNaN(Date.parse(v));
export function validarDestinos(destinos) {
  exigir(destinos && typeof destinos === "object" && !Array.isArray(destinos), "destinos debe ser un objeto { red: destino }");
  for (const [red, d] of Object.entries(destinos)) {
    exigir(REDES.includes(red), `destinos: red "${red}" desconocida (${REDES.join(", ")})`);
    const p = `destinos.${red}`;
    exigir(d && typeof d === "object", `${p} debe ser un objeto`);
    exigir(ESTADOS_DESTINO.includes(d.estado), `${p}.estado "${d.estado}" desconocido`);
    exigir(d.texto === null || (typeof d.texto === "string" && d.texto.trim()), `${p}.texto debe ser null o texto`);
    exigir(d.aprobado === null || d.aprobado === undefined || (d.aprobado && fechaOk(d.aprobado.fecha) && typeof d.aprobado.hashPieza === "string" && (d.aprobado.imagenHash === null || typeof d.aprobado.imagenHash === "string") && (d.aprobado.imagenSha === undefined || d.aprobado.imagenSha === null || typeof d.aprobado.imagenSha === "string")), `${p}.aprobado debe tener fecha, hashPieza, imagenHash e imagenSha`);
    exigir(!d.aprobado || d.aprobado.imagenesSha === undefined || (Array.isArray(d.aprobado.imagenesSha) && d.aprobado.imagenesSha.every((s) => s === null || typeof s === "string")), `${p}.aprobado.imagenesSha debe ser una lista de huellas (una por diapositiva, en orden)`);
    exigir(d.espera === null || d.espera === undefined || (d.espera && typeof d.espera.motivo === "string" && fechaOk(d.espera.fecha)), `${p}.espera debe ser null o tener motivo y fecha`);
    exigir(d.publicacion === null || d.publicacion === undefined || (d.publicacion && typeof d.publicacion.id === "string" && typeof d.publicacion.permalink === "string" && fechaOk(d.publicacion.fecha)), `${p}.publicacion debe tener id, permalink y fecha`);
    exigir(d.estado !== "publicado" || d.publicacion, `${p}: publicado exige publicacion`);
    exigir(d.error === null || d.error === undefined || (d.error && typeof d.error.mensaje === "string" && fechaOk(d.error.fecha) && Number.isInteger(d.error.intentos)), `${p}.error debe tener mensaje, fecha e intentos`);
    for (const k of ["intento", "ultimoIntento"]) {
      const i = d[k];
      exigir(i === null || i === undefined || (i && FASES_INTENTO.includes(i.fase) && fechaOk(i.inicio) && Number.isInteger(i.n) && (i.contenedorId === null || i.contenedorId === undefined || typeof i.contenedorId === "string")), `${p}.${k} debe tener n, fase (${FASES_INTENTO.join("|")}), inicio y contenedorId`);
      exigir(!i || i.hijos === undefined || i.hijos === null || (Array.isArray(i.hijos) && i.hijos.every((h) => typeof h === "string")), `${p}.${k}.hijos debe ser una lista de ids de contenedores hijos`);
    }
    exigir(d.omitido === null || d.omitido === undefined || (d.omitido && fechaOk(d.omitido.fecha)), `${p}.omitido debe tener fecha`);
    exigir(d.estado !== "omitido" || d.omitido, `${p}: omitido exige la fecha de la decisión`);
  }
  return destinos;
}
