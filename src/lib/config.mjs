// Carga y valida la configuración: config.json (global) + cuentas/<id>/config.json (por cuenta).
// La "configuración efectiva" de una cuenta tiene la misma forma que tenía config.json cuando
// solo existía una cuenta, así que el resto de módulos no necesita saber de cuentas.
import { PLANTILLAS } from "./plantillas.mjs";
import fs from "node:fs";
import path from "node:path";
import { esNombreDeSecreto, ORIGENES, VIAS_INSTAGRAM } from "./secretos.mjs";
import { erroresDeConexiones } from "./conexiones.mjs";
import { validarPesos } from "./puntuacion.mjs";
import { FORMATOS, ALERTAS } from "./formatos.mjs";
import { CATEGORIAS } from "./estados.mjs";
import { RE_ID_CUENTA, RE_IDIOMA, RE_COLOR, TIPOS_FUENTE, LOGO_FORMAS, LOGO_TAMANO, COLORES_POR_DEFECTO, AUTOMATICO_POR_DEFECTO, IDIOMA_POR_DEFECTO } from "./cuenta.mjs";

export { RE_ID_CUENTA, LOGO_FORMAS, COLORES_POR_DEFECTO, AUTOMATICO_POR_DEFECTO, IDIOMA_POR_DEFECTO };
export const ESFUERZOS = ["low", "medium", "high", "xhigh", "max"];

function exigir(cond, mensaje, archivo = "config.json") {
  if (!cond) throw new Error(`${archivo}: ${mensaje}`);
}

function validarFuentes(fuentes, archivo, { permitirVacio = false } = {}) {
  exigir(Array.isArray(fuentes), "fuentes debe ser una lista", archivo);
  exigir(fuentes.length > 0 || permitirVacio, "fuentes debe tener al menos una fuente (o apaga automatico.generar)", archivo);
  fuentes.forEach((f, i) => {
    exigir(typeof f.nombre === "string" && f.nombre, `fuentes[${i}].nombre es obligatorio`, archivo);
    exigir(TIPOS_FUENTE.includes(f.tipo), `fuentes[${i}].tipo debe ser ${TIPOS_FUENTE.join(", ")}`, archivo);
    exigir(/^https?:\/\//.test(f.url || ""), `fuentes[${i}].url debe ser una URL`, archivo);
    if (f.tipo === "portada") {
      exigir(typeof f.patronArticulo === "string", `fuentes[${i}].patronArticulo es obligatorio para portada`, archivo);
      try { new RegExp(f.patronArticulo); } catch { exigir(false, `fuentes[${i}].patronArticulo no es una expresión regular válida`, archivo); }
    }
    if (f.excluirSecciones !== undefined) {
      exigir(Array.isArray(f.excluirSecciones), `fuentes[${i}].excluirSecciones debe ser una lista`, archivo);
    }
    // Perfil editorial: idioma de la fuente, prioridad (1 = máxima) y si se descarga el artículo de cada ítem RSS.
    if (f.idioma !== undefined) exigir(typeof f.idioma === "string" && RE_IDIOMA.test(f.idioma), `fuentes[${i}].idioma debe tener la forma xx o xx-XX`, archivo);
    if (f.prioridad !== undefined) exigir(Number.isInteger(f.prioridad) && f.prioridad >= 1, `fuentes[${i}].prioridad debe ser un entero desde 1`, archivo);
    if (f.descargar !== undefined) exigir(typeof f.descargar === "boolean", `fuentes[${i}].descargar debe ser true o false`, archivo);
  });
}

// Perfil editorial configurable de una cuenta (temas, idiomas, puntuación, formatos, criterios de revisión). La voz y las
// reglas de atribución detalladas viven en editorial.md; aquí van los datos que usa el código.
// Frases célebres por cuenta: banco propio (texto, autor, fuente, año y URL opcionales) y extracción de textos reales.
const PREFERIR_FRASES = ["textos", "banco"];
export const FRASES_POR_DEFECTO = Object.freeze({ activo: false, porDia: 1, preferir: "textos", maxTextos: 3, hashtags: [], banco: [] });
function validarFrases(f, archivo) {
  if (f === undefined) return;
  exigir(f && typeof f === "object" && !Array.isArray(f), "frases debe ser un objeto", archivo);
  if (f.activo !== undefined) exigir(typeof f.activo === "boolean", "frases.activo debe ser true o false", archivo);
  if (f.porDia !== undefined) exigir(Number.isInteger(f.porDia) && f.porDia >= 1 && f.porDia <= 5, "frases.porDia debe ser un entero entre 1 y 5", archivo);
  if (f.maxTextos !== undefined) exigir(Number.isInteger(f.maxTextos) && f.maxTextos >= 1 && f.maxTextos <= 10, "frases.maxTextos debe ser un entero entre 1 y 10", archivo);
  if (f.preferir !== undefined) exigir(PREFERIR_FRASES.includes(f.preferir), `frases.preferir debe ser ${PREFERIR_FRASES.join(" o ")}`, archivo);
  if (f.categoria !== undefined) exigir(CATEGORIAS.includes(f.categoria), `frases.categoria debe ser una de ${CATEGORIAS.join(", ")}`, archivo);
  if (f.hashtags !== undefined) exigir(Array.isArray(f.hashtags) && f.hashtags.every((h) => typeof h === "string"), "frases.hashtags debe ser una lista de textos", archivo);
  if (f.urlPorDefecto !== undefined) exigir(typeof f.urlPorDefecto === "string" && /^https?:\/\//.test(f.urlPorDefecto), "frases.urlPorDefecto debe ser una URL http(s)", archivo);
  if (f.banco !== undefined) {
    exigir(Array.isArray(f.banco), "frases.banco debe ser una lista", archivo);
    f.banco.forEach((x, i) => exigir(
      x && typeof x === "object" && typeof x.texto === "string" && x.texto.trim() && x.texto.trim().length <= 320
        && typeof x.autor === "string" && x.autor.trim() && typeof x.fuente === "string"
        && (x.anio === undefined || x.anio === null || Number.isInteger(x.anio))
        && (x.url === undefined || x.url === null || (typeof x.url === "string" && /^https?:\/\//.test(x.url))),
      `frases.banco: la frase ${i + 1} debe tener texto (hasta 320 caracteres), autor y fuente, y opcionalmente anio (entero) y url (http)`, archivo));
  }
}

// Glosas: la cuarteta de un personaje (La Garza) sobre una noticia de la cuenta. Cupo propio y ventana de noticias.
export const GLOSAS_POR_DEFECTO = Object.freeze({ activo: false, porDia: 1, horasVentana: 48, hashtags: [], personaje: Object.freeze({ nombre: "La Garza", cargo: "" }) });
// Diseño de la imagen de la glosa: "garza" (el personaje con el globo, templates/garza.html) o "escrita" (la publicación
// escrita con los versos, la firma y la foto de la noticia, templates/escrita.html). No va en GLOSAS_POR_DEFECTO para que
// la configuración efectiva de las cuentas que no lo declaran no cambie: sin el campo, es "garza".
export const DISENOS_GLOSA = Object.freeze(["garza", "escrita"]);
export function disenoGlosa(config) {
  return config?.glosas?.diseno === "escrita" ? "escrita" : "garza";
}
function validarGlosas(g, archivo, franjas = []) {
  if (g === undefined) return;
  exigir(g && typeof g === "object" && !Array.isArray(g), "glosas debe ser un objeto", archivo);
  if (g.activo !== undefined) exigir(typeof g.activo === "boolean", "glosas.activo debe ser true o false", archivo);
  if (g.porDia !== undefined) exigir(Number.isInteger(g.porDia) && g.porDia >= 1 && g.porDia <= 3, "glosas.porDia debe ser un entero entre 1 y 3", archivo);
  if (g.horasVentana !== undefined) exigir(Number.isInteger(g.horasVentana) && g.horasVentana >= 1 && g.horasVentana <= 168, "glosas.horasVentana debe ser un entero entre 1 y 168", archivo);
  if (g.hashtags !== undefined) exigir(Array.isArray(g.hashtags) && g.hashtags.every((h) => typeof h === "string"), "glosas.hashtags debe ser una lista de textos", archivo);
  if (g.categoria !== undefined) exigir(CATEGORIAS.includes(g.categoria), `glosas.categoria debe ser una de ${CATEGORIAS.join(", ")}`, archivo);
  if (g.diseno !== undefined) exigir(DISENOS_GLOSA.includes(g.diseno), `glosas.diseno debe ser ${DISENOS_GLOSA.join(" o ")}`, archivo);
  // Franjas reservadas a la glosa con la aprobación automática (src/lib/autoaprobar.mjs): horas de la propia cuenta.
  if (g.franjas !== undefined) {
    exigir(Array.isArray(g.franjas) && g.franjas.length > 0, "glosas.franjas debe ser una lista con al menos una hora HH:MM", archivo);
    exigir(new Set(g.franjas).size === g.franjas.length, "glosas.franjas tiene horas repetidas", archivo);
    for (const h of g.franjas) exigir((franjas || []).includes(h), `glosas.franjas: "${h}" no está en las franjas de la cuenta`, archivo);
  }
  if (g.personaje !== undefined) {
    exigir(g.personaje && typeof g.personaje === "object" && !Array.isArray(g.personaje), "glosas.personaje debe ser un objeto con nombre y cargo", archivo);
    if (g.personaje.nombre !== undefined) exigir(typeof g.personaje.nombre === "string" && g.personaje.nombre.trim() && g.personaje.nombre.trim().length <= 40, "glosas.personaje.nombre debe ser un texto de hasta 40 caracteres", archivo);
    if (g.personaje.cargo !== undefined) exigir(typeof g.personaje.cargo === "string" && g.personaje.cargo.length <= 60, "glosas.personaje.cargo debe ser un texto de hasta 60 caracteres", archivo);
  }
}

function validarPerfil(p, archivo) {
  if (p === undefined) return;
  exigir(p && typeof p === "object" && !Array.isArray(p), "perfil debe ser un objeto", archivo);
  exigir(typeof p.nombre === "string" && p.nombre.trim(), "perfil.nombre es obligatorio", archivo);
  exigir(Array.isArray(p.temas) && p.temas.length > 0 && p.temas.every((t) => typeof t === "string" && t.trim()), "perfil.temas debe ser una lista de temas (texto) con al menos uno", archivo);
  exigir(Array.isArray(p.idiomas) && p.idiomas.length > 0 && p.idiomas.every((i) => typeof i === "string" && RE_IDIOMA.test(i)), "perfil.idiomas debe ser una lista de códigos xx o xx-XX", archivo);
  for (const m of validarPesos(p.puntuacion?.pesos)) exigir(false, m, archivo);
  exigir(Number.isInteger(p.puntuacion?.minimo) && p.puntuacion.minimo >= 0 && p.puntuacion.minimo <= 100, "perfil.puntuacion.minimo debe ser un entero entre 0 y 100", archivo);
  exigir(Array.isArray(p.formatos) && p.formatos.length > 0 && p.formatos.every((f) => FORMATOS.includes(f)) && new Set(p.formatos).size === p.formatos.length, `perfil.formatos debe ser una lista sin repetidos de ${FORMATOS.join(", ")}`, archivo);
  if (p.revision !== undefined) {
    exigir(p.revision && typeof p.revision === "object", "perfil.revision debe ser un objeto", archivo);
    if (p.revision.alertas !== undefined) exigir(Array.isArray(p.revision.alertas) && p.revision.alertas.every((a) => ALERTAS.includes(a)), `perfil.revision.alertas solo admite ${ALERTAS.join(", ")}`, archivo);
    if (p.revision.criterios !== undefined) exigir(Array.isArray(p.revision.criterios) && p.revision.criterios.every((c) => typeof c === "string"), "perfil.revision.criterios debe ser una lista de textos", archivo);
  }
  for (const k of ["voz", "referencias"]) if (p[k] !== undefined) exigir(typeof p[k] === "string" || (Array.isArray(p[k]) && p[k].every((s) => typeof s === "string")), `perfil.${k} debe ser texto o una lista de textos`, archivo);
}

function validarFranjas(franjas, archivo) {
  exigir(Array.isArray(franjas) && franjas.length > 0, "franjas debe tener al menos una hora", archivo);
  const vistas = new Set();
  for (const h of franjas) {
    exigir(/^([01]\d|2[0-3]):[0-5]\d$/.test(h), `franjas: "${h}" no tiene formato HH:MM`, archivo);
    exigir(!vistas.has(h), `franjas: "${h}" está repetida`, archivo);
    vistas.add(h);
  }
}

function validarGenerar(g, archivo) {
  for (const k of ["maxPorCorrida", "maxBorradoresPorDia", "candidatosMax", "diasSinRepetir", "maxHorasAntiguedad"]) {
    exigir(Number.isInteger(g?.[k]) && g[k] > 0, `generar.${k} debe ser un entero positivo`, archivo);
  }
  // Opcional: con ese número de borradores sin revisar, GENERAR no llama a Claude (controla coste y acumulación).
  if (g?.maxBorradoresPendientes !== undefined) exigir(Number.isInteger(g.maxBorradoresPendientes) && g.maxBorradoresPendientes > 0, "generar.maxBorradoresPendientes debe ser un entero positivo", archivo);
  // Opcional: solo cuentan para ese tope los borradores creados en las últimas N horas. Para cuentas que se suben a
  // mano: el panel no sabe qué se subió, y un borrador de hace días no debe frenar los nuevos.
  if (g?.ventanaPendientesHoras !== undefined) exigir(Number.isInteger(g.ventanaPendientesHoras) && g.ventanaPendientesHoras >= 1 && g.ventanaPendientesHoras <= 720, "generar.ventanaPendientesHoras debe ser un entero entre 1 y 720", archivo);
  // Opcional: ventana de generación de la cuenta con la aprobación automática (src/lib/autoaprobar.mjs), en horas; sin
  // la clave, VENTANA_GENERACION_HORAS.
  if (g?.ventanaHoras !== undefined) exigir(typeof g.ventanaHoras === "number" && Number.isFinite(g.ventanaHoras) && g.ventanaHoras > 0, "generar.ventanaHoras debe ser un número de horas mayor que 0", archivo);
}

export const LOGO_FORMA_POR_DEFECTO = LOGO_FORMAS[0];
export const LOGO_TAMANO_POR_DEFECTO = LOGO_TAMANO.porDefecto; // px en la imagen de 1080x1350

function validarMarca(marca, archivo) {
  exigir(typeof marca?.nombre === "string" && marca.nombre, "marca.nombre es obligatorio", archivo);
  if (marca.logoForma !== undefined) exigir(LOGO_FORMAS.includes(marca.logoForma), `marca.logoForma debe ser ${LOGO_FORMAS.join(" o ")}`, archivo);
  if (marca.logoTamano !== undefined) exigir(Number.isInteger(marca.logoTamano) && marca.logoTamano >= LOGO_TAMANO.min && marca.logoTamano <= LOGO_TAMANO.max, `marca.logoTamano debe ser un entero entre ${LOGO_TAMANO.min} y ${LOGO_TAMANO.max} (píxeles)`, archivo);
  exigir(typeof marca?.usuario === "string" && marca.usuario.startsWith("@"), "marca.usuario debe empezar con @", archivo);
  exigir(typeof marca?.lema === "string", "marca.lema es obligatorio", archivo);
  if (marca.mostrarFecha !== undefined) exigir(typeof marca.mostrarFecha === "boolean", "marca.mostrarFecha debe ser true o false", archivo);
  if (marca.mostrarCategoria !== undefined) exigir(typeof marca.mostrarCategoria === "boolean", "marca.mostrarCategoria debe ser true o false", archivo);
  if (marca.mostrarLogo !== undefined) exigir(typeof marca.mostrarLogo === "boolean", "marca.mostrarLogo debe ser true o false", archivo);
  // Plantillas de imagen de la cuenta: una lista no vacía de plantillas conocidas (foto, dato, titular, escrita).
  if (marca.plantillas !== undefined) exigir(
    Array.isArray(marca.plantillas) && marca.plantillas.length > 0 && marca.plantillas.every((p) => PLANTILLAS.includes(p)),
    `marca.plantillas debe ser una lista no vacía con plantillas de ${PLANTILLAS.join(", ")}`, archivo);
  if (marca.colores !== undefined) {
    exigir(marca.colores && typeof marca.colores === "object", "marca.colores debe ser un objeto", archivo);
    for (const k of Object.keys(COLORES_POR_DEFECTO)) {
      exigir(typeof marca.colores[k] === "string" && RE_COLOR.test(marca.colores[k]), `marca.colores.${k} es obligatorio y debe ser un color #RRGGBB`, archivo);
    }
  }
}

function validarAutomatico(a, archivo) {
  if (a === undefined) return;
  exigir(a && typeof a === "object", "automatico debe ser un objeto", archivo);
  // aprobar: aprobación automática (src/lib/autoaprobar.mjs); no está en los valores por defecto, así que sin la clave
  // sigue apagada.
  for (const k of [...Object.keys(AUTOMATICO_POR_DEFECTO), "pausa", "aprobar"]) {
    if (a[k] !== undefined) exigir(typeof a[k] === "boolean", `automatico.${k} debe ser true o false`, archivo);
  }
}

// Multicanal (F1): conexiones por red, con interruptor propio que nace apagado.
function validarConexiones(c, archivo) {
  for (const m of erroresDeConexiones(c)) exigir(false, m, archivo);
}

// Panel maestro: una cuenta archivada conserva posts e historial pero no corre en ningún flujo.
function validarArchivo(c, archivo) {
  if (c.archivada !== undefined) exigir(typeof c.archivada === "boolean", "archivada debe ser true o false", archivo);
  if (c.archivadaEn !== undefined) exigir(typeof c.archivadaEn === "string" && !Number.isNaN(Date.parse(c.archivadaEn)), "archivadaEn debe ser una fecha ISO", archivo);
  if (c.archivada === true) exigir(c.automatico?.generar === false && c.automatico?.publicar === false, "archivada: una cuenta archivada debe tener automatico.generar y automatico.publicar en false", archivo);
}

function validarEditorial(e, archivo) {
  if (e === undefined) return;
  exigir(e && typeof e === "object", "editorial debe ser un objeto { temas, tono }", archivo);
  exigir(Array.isArray(e.temas) && e.temas.every((t) => typeof t === "string"), "editorial.temas debe ser una lista de textos", archivo);
  if (e.tono !== undefined) exigir(typeof e.tono === "string", "editorial.tono debe ser texto", archivo);
}

function validarSecretosInstagram(ig, archivo) {
  if (ig?.origen !== undefined) exigir(ORIGENES.includes(ig.origen), `instagram.origen debe ser ${ORIGENES.join(" o ")} (repositorio = secretos del repositorio con nombre; entorno = Environment cuenta-<id>)`, archivo);
  for (const k of ["tokenSecreto", "usuarioIdSecreto"]) {
    if (ig?.[k] !== undefined) exigir(esNombreDeSecreto(ig[k]), `instagram.${k} debe ser un nombre de secreto en mayúsculas (A-Z, 0-9 y _), p. ej. IG_ACCESS_TOKEN_OTRO_MEDIO`, archivo);
  }
}

// Vía de publicación de Instagram (instagram.via, "graph" por defecto) y, para "blotato", el bloque
// blotato: { cuentaId (id de la cuenta de Instagram conectada en Blotato), claveSecreto (nombre del secreto con la clave) }.
// La clave de Blotato es un secreto del repositorio: la vía "blotato" no se combina con el origen Environment.
function validarVia(c, archivo) {
  const via = c?.instagram?.via;
  if (via !== undefined) exigir(VIAS_INSTAGRAM.includes(via), `instagram.via debe ser ${VIAS_INSTAGRAM.join(" o ")} (graph = Graph API de Meta; blotato = API de Blotato)`, archivo);
  if (via === "blotato") {
    exigir(c.blotato !== undefined && c.blotato !== null, "blotato es obligatorio con instagram.via = blotato: { cuentaId, claveSecreto }", archivo);
    exigir(c.instagram?.origen !== "entorno", "instagram.via = blotato usa el secreto de repositorio blotato.claveSecreto: no se combina con instagram.origen = entorno", archivo);
  }
  const b = c?.blotato;
  if (b === undefined) return;
  exigir(b && typeof b === "object" && !Array.isArray(b), "blotato debe ser un objeto { cuentaId, claveSecreto }", archivo);
  exigir(typeof b.cuentaId === "string" && b.cuentaId.trim() !== "", "blotato.cuentaId debe ser un texto no vacío (id de la cuenta de Instagram en Blotato, p. ej. \"76431\")", archivo);
  exigir(esNombreDeSecreto(b.claveSecreto), "blotato.claveSecreto debe ser un nombre de secreto en mayúsculas (A-Z, 0-9 y _), p. ej. BLOTATO_API_KEY", archivo);
}

// Métricas (fase 1): recogida diaria opcional, apagada por defecto e independiente de automatico.*.
function validarMetricas(m, archivo) {
  if (m === undefined) return;
  exigir(m && typeof m === "object" && !Array.isArray(m), "metricas debe ser un objeto", archivo);
  if (m.recoger !== undefined) exigir(typeof m.recoger === "boolean", "metricas.recoger debe ser true o false", archivo);
  for (const k of ["maxLlamadas", "maxPaginas", "maxPublicaciones", "ventanaDias"]) {
    if (m[k] !== undefined) exigir(Number.isInteger(m[k]) && m[k] > 0, `metricas.${k} debe ser un entero positivo`, archivo);
  }
}

function validarIlustracionesGlobal(il, archivo) {
  exigir(il && typeof il === "object", "ilustraciones es obligatorio", archivo);
  exigir(typeof il.activo === "boolean", "ilustraciones.activo debe ser true o false", archivo);
  exigir(il.proveedor === "gemini", "ilustraciones.proveedor debe ser gemini", archivo);
  exigir(typeof il.modelo === "string" && il.modelo.trim(), "ilustraciones.modelo es obligatorio", archivo);
  exigir(["512px", "1K", "2K"].includes(il.tamano), "ilustraciones.tamano debe ser 512px, 1K o 2K", archivo);
  exigir(Number.isInteger(il.timeoutMs) && il.timeoutMs > 0, "ilustraciones.timeoutMs debe ser un entero positivo", archivo);
  exigir(Number.isInteger(il.maxPorCorrida) && il.maxPorCorrida > 0, "ilustraciones.maxPorCorrida debe ser un entero positivo", archivo);
}

function validarIlustracionesCuenta(il, archivo) {
  exigir(il && typeof il === "object", "ilustraciones (estilo y rotulo) es obligatorio", archivo);
  exigir(typeof il.estilo === "string" && il.estilo.trim(), "ilustraciones.estilo es obligatorio", archivo);
  exigir(typeof il.rotulo === "string", "ilustraciones.rotulo debe ser texto (vacío = sin rótulo en la imagen)", archivo);
}

function validarComunes(cfg, archivo) {
  exigir(typeof cfg.zonaHoraria === "string", "zonaHoraria es obligatoria", archivo);
  exigir(/^https:\/\/[^/]+/.test(cfg.pages?.baseUrl || ""), "pages.baseUrl debe ser una URL https", archivo);
  exigir(typeof cfg.claude?.modelo === "string" && cfg.claude.modelo, "claude.modelo es obligatorio", archivo);
  exigir(ESFUERZOS.includes(cfg.claude?.esfuerzo), `claude.esfuerzo debe ser uno de ${ESFUERZOS.join(", ")}`, archivo);
  exigir(/^v\d+\.\d+$/.test(cfg.instagram?.apiVersion || ""), "instagram.apiVersion debe tener la forma vNN.N", archivo);
  exigir(Number.isInteger(cfg.archivarDespuesDeDias) && cfg.archivarDespuesDeDias > 0, "archivarDespuesDeDias debe ser un entero positivo", archivo);
}

// Configuración global (config.json de la raíz): lo compartido entre cuentas + la lista de cuentas.
export function validarGlobal(g) {
  exigir(g && typeof g === "object", "debe ser un objeto");
  validarComunes(g, "config.json");
  validarIlustracionesGlobal(g.ilustraciones, "config.json");
  exigir(Array.isArray(g.cuentas) && g.cuentas.length > 0, "cuentas debe ser una lista con al menos un id de cuenta");
  const vistos = new Set();
  for (const id of g.cuentas) {
    exigir(typeof id === "string" && RE_ID_CUENTA.test(id), `cuentas: "${id}" no es un id de cuenta válido (minúsculas, dígitos y guiones)`);
    exigir(!vistos.has(id), `cuentas: "${id}" está repetida`);
    vistos.add(id);
  }
  return g;
}

export const CLAVES_DE_CUENTA = ["frases", "glosas", "nombre", "idioma", "zonaHoraria", "automatico", "marca", "fuentes", "generar", "franjas", "ilustraciones", "instagram", "editorial", "archivada", "archivadaEn", "metricas", "conexiones", "perfil", "blotato"];
const CLAVES_SOLO_GLOBALES = ["pages", "claude", "archivarDespuesDeDias", "cuentas"];

// Configuración de una cuenta (cuentas/<id>/config.json).
export function validarCuenta(c, id) {
  const archivo = `cuentas/${id}/config.json`;
  exigir(typeof id === "string" && RE_ID_CUENTA.test(id), `"${id}" no es un id de cuenta válido (minúsculas, dígitos y guiones)`, "id de cuenta");
  exigir(c && typeof c === "object", "debe ser un objeto", archivo);
  for (const k of CLAVES_SOLO_GLOBALES) exigir(c[k] === undefined, `${k} es global: va en el config.json de la raíz, no en la cuenta`, archivo);
  exigir(typeof c.nombre === "string" && c.nombre.trim(), "nombre es obligatorio", archivo);
  if (c.idioma !== undefined) exigir(typeof c.idioma === "string" && RE_IDIOMA.test(c.idioma), `idioma "${c.idioma}" debe tener la forma xx o xx-XX (p. ej. es-PA)`, archivo);
  if (c.zonaHoraria !== undefined) exigir(typeof c.zonaHoraria === "string" && c.zonaHoraria, "zonaHoraria debe ser texto", archivo);
  validarAutomatico(c.automatico, archivo);
  validarArchivo(c, archivo);
  validarEditorial(c.editorial, archivo);
  validarMarca(c.marca, archivo);
  validarFuentes(c.fuentes, archivo, { permitirVacio: c.automatico?.generar === false });
  validarGenerar(c.generar, archivo);
  validarFranjas(c.franjas, archivo);
  validarIlustracionesCuenta(c.ilustraciones, archivo);
  validarSecretosInstagram(c.instagram, archivo);
  validarVia(c, archivo);
  validarMetricas(c.metricas, archivo);
  validarConexiones(c.conexiones, archivo);
  validarPerfil(c.perfil, archivo);
  validarFrases(c.frases, archivo);
  validarGlosas(c.glosas, archivo, c.franjas);
  return c;
}

// Configuración efectiva: la forma "de siempre" (una sola cuenta) más cuenta, nombre, idioma y rutas.
export function validarConfig(cfg) {
  exigir(cfg && typeof cfg === "object", "debe ser un objeto");
  validarAutomatico(cfg.automatico, "config.json");
  validarMarca(cfg.marca, "config.json");
  validarComunes(cfg, "config.json");
  validarFuentes(cfg.fuentes, "config.json", { permitirVacio: cfg.automatico?.generar === false });
  validarGenerar(cfg.generar, "config.json");
  validarFranjas(cfg.franjas, "config.json");
  validarSecretosInstagram(cfg.instagram, "config.json");
  validarVia(cfg, "config.json");
  validarIlustracionesGlobal(cfg.ilustraciones, "config.json");
  validarIlustracionesCuenta(cfg.ilustraciones, "config.json");
  validarMetricas(cfg.metricas, "config.json");
  validarConexiones(cfg.conexiones, "config.json");
  validarPerfil(cfg.perfil, "config.json");
  validarFrases(cfg.frases, "config.json");
  validarGlosas(cfg.glosas, "config.json", cfg.franjas);
  if (cfg.cuenta !== undefined) exigir(RE_ID_CUENTA.test(String(cfg.cuenta)), `cuenta "${cfg.cuenta}" no es un id válido`);
  if (cfg.idioma !== undefined) exigir(RE_IDIOMA.test(String(cfg.idioma)), `idioma "${cfg.idioma}" debe tener la forma xx o xx-XX`);
  return cfg;
}

export function rutasDeCuenta(id) {
  const carpeta = `cuentas/${id}`;
  return { carpeta, editorial: `${carpeta}/editorial.md`, logo: `${carpeta}/logo.png`, personaje: `${carpeta}/garza.png`, datos: `data/${id}` };
}

export function configDeCuenta(global, cuenta, id) {
  validarGlobal(global);
  validarCuenta(cuenta, id);
  exigir(global.cuentas.includes(id), `cuentas no incluye "${id}"`);
  const { cuentas, ...compartido } = global;
  const propias = Object.fromEntries(CLAVES_DE_CUENTA.filter((k) => cuenta[k] !== undefined).map((k) => [k, cuenta[k]]));
  const efectiva = {
    ...compartido,
    ...propias,
    cuenta: id,
    cuentaPrincipal: global.cuentas[0],
    archivada: cuenta.archivada === true,
    nombre: cuenta.nombre,
    idioma: cuenta.idioma || IDIOMA_POR_DEFECTO,
    automatico: { ...AUTOMATICO_POR_DEFECTO, ...(cuenta.automatico || {}) }, // pausa: solo si la cuenta la declara
    conexiones: { ...(cuenta.conexiones || {}) }, // nunca se hereda de otra cuenta
    marca: { ...cuenta.marca, logoForma: cuenta.marca.logoForma || LOGO_FORMA_POR_DEFECTO, logoTamano: cuenta.marca.logoTamano || LOGO_TAMANO_POR_DEFECTO, colores: { ...COLORES_POR_DEFECTO, ...(cuenta.marca.colores || {}) } },
    zonaHoraria: cuenta.zonaHoraria || global.zonaHoraria,
    instagram: { apiVersion: global.instagram.apiVersion, origen: "repositorio", ...cuenta.instagram },
    ilustraciones: { ...global.ilustraciones, ...cuenta.ilustraciones },
    metricas: { recoger: false, ...(cuenta.metricas || {}) },
    frases: { ...FRASES_POR_DEFECTO, ...(cuenta.frases || {}) },
    glosas: { ...GLOSAS_POR_DEFECTO, ...(cuenta.glosas || {}), personaje: { ...GLOSAS_POR_DEFECTO.personaje, ...(cuenta.glosas?.personaje || {}) } },
    rutas: rutasDeCuenta(id),
  };
  return validarConfig(efectiva);
}

export function cargarGlobal(ruta = "config.json") {
  return validarGlobal(JSON.parse(fs.readFileSync(ruta, "utf8")));
}

export function cargarCuenta(raiz, id) {
  const ruta = path.join(raiz, "cuentas", id, "config.json");
  if (!fs.existsSync(ruta)) throw new Error(`Falta cuentas/${id}/config.json`);
  let c;
  try { c = JSON.parse(fs.readFileSync(ruta, "utf8")); } catch (err) { throw new Error(`cuentas/${id}/config.json: JSON inválido (${err.message})`); }
  return validarCuenta(c, id);
}

// Todas las cuentas activas con su configuración efectiva. Una cuenta inválida se reporta en
// `errores` y no impide cargar las demás.
export function cargarConfiguracion(raiz = ".") {
  const global = cargarGlobal(path.join(raiz, "config.json"));
  const cuentas = [];
  const errores = [];
  for (const id of global.cuentas) {
    try { cuentas.push(configDeCuenta(global, cargarCuenta(raiz, id), id)); }
    catch (err) { errores.push({ cuenta: id, mensaje: err.message }); }
  }
  return { global, cuentas, errores };
}

// Compatibilidad: configuración efectiva de la primera cuenta (herramientas y pruebas de un solo flujo).
export function cargarConfig(ruta = "config.json") {
  const raiz = path.dirname(path.resolve(ruta));
  const global = cargarGlobal(ruta);
  const id = global.cuentas[0];
  return configDeCuenta(global, cargarCuenta(raiz, id), id);
}

// Lo que el panel necesita de cada cuenta (nunca nombres de secretos ni fuentes).
export function resumenParaPanel(cuentas) {
  if (!cuentas.length) throw new Error("config.json: ninguna cuenta válida");
  const principal = cuentas.find((c) => c.cuenta === cuentas[0].cuentaPrincipal) || cuentas[0];
  return {
    cuentaPrincipal: cuentas[0].cuentaPrincipal, // primera cuenta declarada: dueña de los posts sin campo `cuenta`
    zonaHoraria: principal.zonaHoraria,
    franjas: principal.franjas,
    marca: principal.marca,
    cuentas: cuentas.map((c) => ({ id: c.cuenta, nombre: c.nombre, idioma: c.idioma, zonaHoraria: c.zonaHoraria, marca: c.marca, franjas: c.franjas, automatico: c.automatico, archivada: c.archivada === true, glosas: { activo: c.glosas?.activo === true, personaje: { ...(c.glosas?.personaje || {}) } } })),
  };
}
