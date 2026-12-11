// PUBLICAR: posts programados con hora cumplida → sus destinos (Instagram; F1: páginas de Facebook; F2: perfiles de Threads).
// Reglas (docs/superpowers/specs/2026-09-09-multicanal-design.md §3.4 y §4): cada destino se reserva y se SUBE al remoto
// antes de enviar; un fallo en una red no bloquea a las demás; un publicado nunca se repite; un incierto se conserva
// hasta reconciliar con evidencia (ids de contenedor) o decidirlo a mano; apagar una red no omite su entrega.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { cargarConfiguracion, cargarGlobal, cargarCuenta, configDeCuenta } from "./lib/config.mjs";
import { leerPosts, escribirPost, CUENTA_LEGADO } from "./lib/posts.mjs";
import { marcarError, imagenDesactualizada, vencerAutomatico, hashTexto } from "./lib/estados.mjs";
import { crearClienteInstagram } from "./lib/instagram.mjs";
import { crearClienteBlotato, esAgendaAmbigua } from "./lib/blotato.mjs";
import { crearClienteFacebook } from "./lib/facebook.mjs";
import { crearClienteThreads } from "./lib/threads.mjs";
import { vencidoAutomatico } from "./lib/autoaprobar.mjs";
import { esPublicable, formatoDe } from "./lib/formatos.mjs";
import { esCarrusel, imagenesDe, LIMITES_CARRUSEL, validarCarruselPara } from "./lib/destinos.mjs";

const mismaLista = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// Campos extra del destino o de su intento que destinos.mjs no gestiona (la marca de vía, la nota del caption).
const conCampoDestino = (post, red, campos) => ({ ...post, destinos: { ...destinosDe(post), [red]: { ...destinosDe(post)[red], ...campos } } });
const conIntento = (post, red, campos) => conCampoDestino(post, red, { intento: { ...destinosDe(post)[red].intento, ...campos } });
import { claveDia, horaMinutoDeIso } from "./lib/fechas.mjs";
import { ocultarSecretos, leerSecretos, leerSecretosDeRed, nombresDeSecretos, origenDeSecretos, describirCredenciales, viaInstagram, nombreClaveBlotato } from "./lib/secretos.mjs";
import { todasFallaron, anotarFallos, resumirResultados } from "./lib/corrida.mjs";
import {
  REDES, NOMBRES_RED, destinosDe, reservarDestino, avanzarIntento, marcarDestinoPublicado, marcarDestinoError, marcarDestinoIncierto,
  decidirIncierto, marcarEspera, esAgenda, agendasPendientes, agendasSinResolver, aplicarResultadoAgenda, sincronizarLegado,
  MARGEN_AGENDA_MS as MARGEN_AGENDA, PLAZO_CONFIRMAR_AGENDA_MS,
} from "./lib/destinos.mjs";
import { descargarHuella } from "./lib/huella.mjs";
import { proponerVersion, medirVersion } from "./lib/versiones.mjs";
import { REDES_CONEXION, destinosEncendidos, pausaGeneral, identificadorDe, conexionDe } from "./lib/conexiones.mjs";
import { esIncierto } from "./lib/incierto.mjs";
import { persistenciaLocal, crearPersistenciaGit } from "./lib/persistencia.mjs";

const MAX_ESPERAS_IMAGEN = 3;

export function leerTokenInfo(raiz, rutaDatos = "data") {
  const ruta = path.join(raiz, rutaDatos, "token-info.json");
  if (!fs.existsSync(ruta)) return { vence: null };
  try { return JSON.parse(fs.readFileSync(ruta, "utf8")); } catch { return { vence: null }; }
}

function avisarToken(raiz, ahora, config, log) {
  const rutaDatos = config.rutas?.datos || "data";
  const info = leerTokenInfo(raiz, rutaDatos);
  if (!info.vence) { log.warn(`${rutaDatos}/token-info.json: caducidad del token de Instagram desconocida.`); return; }
  const dias = Math.floor((Date.parse(info.vence) - Date.parse(claveDia(ahora, config.zonaHoraria))) / 86400000);
  if (dias < 7) log.warn(`El token de Instagram vence en ${dias} días (${info.vence}); revisa renovar-token.yml.`);
}

// Configuración de la cuenta tal como está en disco AHORA (tras sincronizar): así se respeta un interruptor o una pausa
// que el operador cambió desde el panel mientras corría la publicación. Si no se puede leer, se usa la de la corrida.
function leerConfigDeDisco(raiz, config) {
  try {
    const global = cargarGlobal(path.join(raiz, "config.json"));
    return configDeCuenta(global, cargarCuenta(raiz, config.cuenta), config.cuenta);
  } catch {
    return config;
  }
}

// Reconciliación con evidencia de un intento anterior (destino incierto o vuelto a pendiente por el operador).
//   { resultado: "publicado", publicacion } · { resultado: "pendiente", reanudarCon } · { resultado: "incierto", motivo }
// Por construcción, la llamada que publica solo se hace con la fase "enviando" ya persistida: un intento en fase
// "reservado" o "contenedor" no llegó a enviar nada. Nunca se usa el texto como evidencia.
// `reanudarCon`: { contenedorId, hijos } con lo que se puede reutilizar sin duplicar (un carrusel guarda sus contenedores
// hijos —o fotos sin publicar en Facebook— además del contenedor padre).
export async function reconciliarDestino({ red, cliente, destino, intento, ahora = new Date() }) {
  const cid = intento?.contenedorId || null;
  const hijos = Array.isArray(intento?.hijos) && intento.hijos.length ? intento.hijos : null;
  if (!intento || intento.fase === "reservado") return { resultado: "pendiente", reanudarCon: null };
  if (red === "instagram") {
    // Cada vía consulta solo sus propios intentos (marca intento.via = "blotato"): un id de contenedor de la Graph API no
    // se pregunta a Blotato ni un postSubmissionId a la Graph API. El de la otra vía queda en manos del operador.
    const deBlotato = intento.via === "blotato";
    const clienteBlotato = cliente?.envioEnUnPaso === true;
    if (deBlotato !== clienteBlotato) return reconciliarDeOtraVia({ destino, intento, deBlotato });
    if (clienteBlotato) return reconciliarEnvioEnUnPaso({ cliente, destino, intento, cid, ahora });
  }
  if (!cid && !hijos) return { resultado: "pendiente", reanudarCon: null };
  if (red === "facebook") {
    const ids = hijos || [cid];
    if (intento.fase === "enviando") {
      const pub = await cliente.publicacionConContenedor(hijos || cid, { desde: intento.inicio });
      if (pub) return { resultado: "publicado", publicacion: pub };
    }
    let existentes = 0;
    for (const id of ids) if (await cliente.existeContenedor(id)) existentes++;
    if (intento.fase === "enviando" && destino.estado === "incierto") {
      return { resultado: "incierto", motivo: `sin evidencia: no aparece ninguna publicación con ${ids.length > 1 ? "las fotos" : "la foto"} ${ids.join(", ")} en el muro de la página; comprueba la página y decide en el panel` };
    }
    return { resultado: "pendiente", reanudarCon: existentes === ids.length ? (hijos ? { hijos } : { contenedorId: cid }) : null };
  }
  if (red === "instagram" || red === "threads") {
    // Misma forma en Instagram y Threads: el contenedor conserva su estado y, publicado, el mismo id da el medio y su enlace.
    if (!cid) {
      // Solo hay hijos (se interrumpió antes de crear el carrusel): se reutilizan si siguen listos; si no, se crean otros.
      for (const h of hijos) { const e = await cliente.estadoContenedor(h); if (e.estado !== "FINISHED") return { resultado: "pendiente", reanudarCon: null }; }
      return { resultado: "pendiente", reanudarCon: { hijos } };
    }
    const e = await cliente.estadoContenedor(cid);
    if (e.estado === "PUBLISHED") {
      const medio = typeof cliente.medioPorContenedor === "function" ? await cliente.medioPorContenedor(cid) : null;
      if (medio) return { resultado: "publicado", publicacion: { id: medio.idMedia, permalink: medio.permalink } };
      return { resultado: "incierto", motivo: `${NOMBRES_RED[red]} confirma que el contenedor ${cid} se publicó (PUBLISHED) pero no expone el enlace: márcalo como publicado desde el panel con el enlace de la app` };
    }
    if (e.estado === "FINISHED") return { resultado: "pendiente", reanudarCon: { contenedorId: cid, hijos } };
    if (e.estado === "IN_PROGRESS") return { resultado: "incierto", motivo: `el contenedor ${cid} sigue en proceso (IN_PROGRESS); se vuelve a comprobar en la próxima corrida` };
    if (e.estado === "ERROR" || e.estado === "EXPIRED") return { resultado: "pendiente", reanudarCon: null };
    if (intento.fase === "enviando" && destino.estado === "incierto") return { resultado: "incierto", motivo: `estado del contenedor ${cid} desconocido (${e.detalle || "sin detalle"}); comprueba la cuenta y decide en el panel` };
    return { resultado: "pendiente", reanudarCon: null };
  }
  return { resultado: "incierto", motivo: `red ${red} sin reconciliación automática` };
}

// Intento de la otra vía (la cuenta cambió entre Graph API y Blotato): su id no se puede consultar con este cliente. Un
// incierto sigue incierto hasta que el operador lo compruebe en Instagram y decida; con su decisión (pendiente, o un
// intento que no llegó a enviarse) se envía por la vía actual.
function reconciliarDeOtraVia({ destino, intento, deBlotato }) {
  if (destino.estado === "incierto") {
    const via = deBlotato ? "Blotato" : "la Graph API";
    return { resultado: "incierto", motivo: `el intento anterior se hizo por ${via}${intento.contenedorId ? ` (${intento.contenedorId})` : ""} y la cuenta publica ahora por otra vía: no se puede consultar su estado; comprueba la cuenta de Instagram y decide en el panel` };
  }
  return { resultado: "pendiente", reanudarCon: null };
}

// Plazo durante el que un envío que Blotato aún tiene en marcha (in-progress / scheduled) bloquea un reenvío decidido por
// el operador («volver a pendiente» o Reintentar), contado desde el inicio de ese intento.
export const PLAZO_EN_CURSO_BLOTATO_MS = 2 * 60 * 60 * 1000;

// Instagram por Blotato (cliente con envioEnUnPaso): crear la publicación ES enviarla, así que la fase «enviando» se
// persiste antes de crearla y su id de seguimiento (postSubmissionId) queda como contenedorId en cuanto llega. Evidencia:
//   published → publicado (con su enlace), siempre.
//   Destino incierto (nadie ha decidido): failed → error con el errorMessage; in-progress, scheduled o no encontrado →
//   sigue incierto (nunca se reenvía solo).
//   Destino pendiente por decisión del operador (volver a pendiente o Reintentar): failed → manda su decisión (se envía);
//   in-progress / scheduled con menos de 2 h desde el intento → "en-curso" (no se reenvía: Blotato aún puede publicarlo);
//   pasadas 2 h, o no encontrado → manda su decisión.
// Sin id (corte de red al crearla): sin evidencia posible; un incierto sigue incierto hasta que el operador decida.
// Resultados extra respecto a las demás redes: { resultado: "error", mensaje } y { resultado: "en-curso", motivo }.
async function reconciliarEnvioEnUnPaso({ cliente, destino, intento, cid, ahora }) {
  const incierto = destino.estado === "incierto";
  if (!cid) {
    if (esAgenda(intento) && incierto) {
      // Sin id de seguimiento, pasada la hora + 5 min se busca en la lista de publicaciones de Blotato (cuenta, hora, texto).
      const h = Date.parse(intento.hora);
      if (!Number.isNaN(h) && ahora.getTime() >= h + ESPERA_CONFIRMAR_AGENDA_MS && typeof cliente.buscarPublicado === "function") {
        const b = await cliente.buscarPublicado({ hora: intento.hora, texto: intento.extracto || "" });
        if (b?.estado === "publicado") return { resultado: "publicado", publicacion: { id: "blotato", permalink: b.url || "" } };
        if (b?.estado === "fallido") return { resultado: "error", mensaje: `Blotato no pudo publicar en Instagram: ${b.mensaje || "sin detalle"}` };
      }
      return { resultado: "incierto", motivo: "sin evidencia: se pidió a Blotato agendarlo y no hubo respuesta (no hay id de seguimiento); comprueba la cuenta de Instagram y la agenda de Blotato y decide en el panel" };
    }
    if (intento.fase === "enviando" && incierto) return { resultado: "incierto", motivo: "sin evidencia: se envió a Blotato y no hubo respuesta (no hay id de seguimiento); comprueba la cuenta de Instagram y decide en el panel" };
    return { resultado: "pendiente", reanudarCon: null };
  }
  const e = await cliente.estadoContenedor(cid);
  if (e.estado === "PUBLISHED") return { resultado: "publicado", publicacion: { id: cid, permalink: e.permalink || "" } };
  if (incierto) {
    if (e.estado === "ERROR") return { resultado: "error", mensaje: `Blotato no pudo publicar en Instagram: ${e.detalle || "sin detalle"}` };
    // Un agendado: su id puede no resolverse nunca en GET /posts/{id}; se busca la publicación en la lista de Blotato.
    if (esAgenda(intento) && intento.hora && typeof cliente.buscarPublicado === "function") {
      const b = await cliente.buscarPublicado({ hora: intento.hora, texto: intento.extracto || "" });
      if (b?.estado === "publicado") return { resultado: "publicado", publicacion: { id: cid, permalink: b.url || "" } };
      if (b?.estado === "fallido") return { resultado: "error", mensaje: `Blotato no pudo publicar en Instagram: ${b.mensaje || "sin detalle"}` };
    }
    return { resultado: "incierto", motivo: `Blotato aún no confirma la publicación ${cid} (${e.detalle || "sin detalle"}); se vuelve a comprobar en la próxima corrida o decide en el panel` };
  }
  if (e.estado === "EN_CURSO") {
    const desde = Date.parse(intento.inicio || intento.actualizado || "");
    const transcurrido = Number.isNaN(desde) ? Infinity : ahora.getTime() - desde;
    if (transcurrido < PLAZO_EN_CURSO_BLOTATO_MS) {
      return { resultado: "en-curso", motivo: `Blotato aún tiene en marcha el envío ${cid} (${e.detalle || "en curso"}): no se reenvía hasta 2 h después del intento (${new Date(desde + PLAZO_EN_CURSO_BLOTATO_MS).toISOString()}) salvo que se publique o falle antes` };
    }
  }
  return { resultado: "pendiente", reanudarCon: null };
}

// Agenda en Blotato (docs/superpowers/specs/2026-12-11-blotato-agenda-design.md). Solo cuentas con instagram.via =
// "blotato" y un cliente que sabe agendar. Un programado cuya hora aún no llegó (con más de MARGEN_AGENDA_MS por delante
// y dentro de HORIZONTE_AGENDA_MS) se agenda en Blotato con scheduledTime = su hora: Blotato lo publica a la hora exacta
// aunque GitHub no corra el publicador. El agendado vive en el intento del destino Instagram (fase "agendado") con
// { via, contenedorId: postSubmissionId, hora, huella, agendaId, extracto }; el destino sigue pendiente y el post sigue
// programado. Cada corrida lo vigila: si el operador lo cambió, lo cancela (DELETE 204) y lo agenda de nuevo; pasada la
// hora confirma publicado / fallido / incierto. Nunca se crea otro envío del mismo post sin una cancelación confirmada.
export const MARGEN_AGENDA_MS = MARGEN_AGENDA;
export const ESPERA_CONFIRMAR_AGENDA_MS = 5 * 60 * 1000;
export const PLAZO_INCIERTO_AGENDA_MS = PLAZO_CONFIRMAR_AGENDA_MS;
export const HORIZONTE_AGENDA_MS = 7 * 24 * 60 * 60 * 1000;
const LARGO_EXTRACTO = 120;
const METODOS_AGENDA = ["agendarPublicacion", "buscarAgenda", "cancelarAgenda", "buscarPublicado", "estadoContenedor"];
export const puedeAgendar = (cliente) => cliente?.envioEnUnPaso === true && METODOS_AGENDA.every((m) => typeof cliente[m] === "function");

// Huella de lo agendado: el texto final del caption y las imágenes (URL y receta, en orden). Si cambia, se re-agenda.
export function huellaAgenda(post, texto) {
  return hashTexto(JSON.stringify({ texto: String(texto ?? ""), imagenes: imagenesDe(post).map((i) => [i.url ?? null, i.hash ?? null]) }));
}
const textoInstagramDe = (post) => destinosDe(post).instagram?.texto ?? proponerVersion(post, "instagram").texto;

export async function ejecutarPublicar({ config, raiz = process.cwd(), ahora = new Date(), ig = null, clientes = {}, persistencia = null, leerConfigActual = null, huellaImagenDe = null, clienteAgenda = null, log = console, dryRun = false }) {
  // Una cuenta archivada no publica ni agenda nada; solo se vigilan sus agendados en Blotato (ver más abajo).
  if (!config.archivada && /CAMBIAR/.test(config.pages.baseUrl)) throw new Error("config.json: pages.baseUrl todavía tiene el valor CAMBIAR");
  const dir = path.join(raiz, "posts");
  const iso = ahora.toISOString();
  const cuenta = config.cuenta || CUENTA_LEGADO;
  const resumen = { publicados: [], errores: [], pospuestos: [], inciertos: [], destinos: {} };
  const persist = persistencia || persistenciaLocal();
  const todosClientes = { ...clientes, instagram: clientes.instagram ?? ig ?? null };
  const leerDeCuenta = ({ callado = false } = {}) => leerPosts(dir, { cuentaPorDefecto: config.cuentaPrincipal || CUENTA_LEGADO, ...(callado ? { log: { warn: () => {} } } : {}) }).filter((p) => p.cuenta === cuenta);
  const encendidos = pausaGeneral(config) || config.archivada ? [] : destinosEncendidos(config);
  // Agenda en Blotato: antes que nada se vigilan los agendados (también con la cuenta en pausa, apagada o archivada: los
  // que no llegaron a su hora se cancelan; los pasados se confirman).
  const viaBlotato = viaInstagram(config) === "blotato";
  if (!viaBlotato) {
    // Agendados vivos de una cuenta que ya no publica por Blotato: nadie los vigila ni los cancela; Blotato los publicará.
    const vivos = leerDeCuenta({ callado: true }).filter((p) => {
      const d = destinosDe(p).instagram;
      return (d && ["pendiente", "incierto"].includes(d.estado) && esAgenda(d.intento)) || agendasSinResolver(p).length;
    });
    if (vivos.length) log.warn(`Cuenta ${cuenta}: ${vivos.length} pieza(s) con agenda viva en Blotato (${vivos.map((p) => p.id).join(", ")}), pero la vía de Instagram de la cuenta ya no es Blotato (instagram.via = "${config.instagram?.via || "graph"}"): no se vigilan ni se cancelan y Blotato las publicará a su hora. Vuelve a poner instagram.via = "blotato" o cancélalas en Blotato y decide cada una en el panel.`);
  }
  if (viaBlotato) {
    const v = await vigilarAgendas({ config, dir, cuenta, ahora, iso, persist, log, dryRun, resumen, apagado: !encendidos.includes("instagram"), leerDeCuenta,
      obtenerCliente: async () => todosClientes.instagram || (clienteAgenda ? clienteAgenda() : null) });
    if (v?.abortar) { log.warn(`Cuenta ${cuenta}: ${v.abortar}; no se publica ni se agenda nada en esta corrida.`); return { ...resumen, motivo: "persistencia" }; }
  }
  if (config.archivada) return { ...resumen, motivo: "archivada" };
  const deCuenta = leerDeCuenta();
  const programados = deCuenta
    .filter((p) => p.estado === "programado" && Date.parse(p.programado) <= ahora.getTime())
    .sort((a, b) => Date.parse(a.programado) - Date.parse(b.programado));
  // Los vencidos (automáticos con más de 3 h de retraso) se descartan más abajo, tras las comprobaciones de pausa y destinos.
  let listos = programados;
  if (pausaGeneral(config)) {
    log.info(`Cuenta ${cuenta}: pausa general (automatico.pausa); ${listos.length} programado(s) quedan en cola en todas las redes.`);
    return { ...resumen, motivo: "pausa-general", pospuestos: listos.map((p) => p.id) };
  }
  if (!encendidos.length) {
    log.info(`Cuenta ${cuenta}: publicación automática desactivada en todas las redes; ${listos.length} programado(s) quedan en cola.`);
    return { ...resumen, motivo: "publicar-desactivado", pospuestos: listos.map((p) => p.id) };
  }
  // Por agendar en Blotato: programados con la hora por llegar (más de 2 min y como mucho 7 días), su destino Instagram
  // pendiente sin intento y ninguna agenda retirada sin resolver (nunca dos agendas de la misma pieza).
  const agenda = viaBlotato && encendidos.includes("instagram") && puedeAgendar(todosClientes.instagram);
  const porAgendar = agenda ? deCuenta.filter((p) => {
    const t = Date.parse(p.programado);
    const d = destinosDe(p).instagram;
    return p.estado === "programado" && t > ahora.getTime() + MARGEN_AGENDA_MS && t <= ahora.getTime() + HORIZONTE_AGENDA_MS
      && d?.estado === "pendiente" && !d.intento && !agendasPendientes(p).length;
  }).sort((a, b) => Date.parse(a.programado) - Date.parse(b.programado)) : [];
  // Freno de noticia vieja: un automático que no salió a su hora ya no es noticia; se descarta con motivo, no sale tarde.
  for (const p of programados.filter((x) => vencidoAutomatico(x, ahora))) {
    const horas = ((ahora.getTime() - Date.parse(p.programado)) / 3600000).toFixed(1);
    log.info(`${p.id}: ${horas} h de retraso sobre su hora; se descarta (vencido-automatico).${dryRun ? " [dry-run: no se escribe]" : ""}`);
    // Solo se escribe en disco: lo commitea el último paso `if: always()` «Guardar cambios» del workflow (git add posts).
    // Si un descartarLocal posterior lo pierde, la siguiente corrida lo vuelve a descartar (idempotente).
    if (!dryRun) escribirPost(dir, vencerAutomatico(p, iso));
    resumen.descartados = [...(resumen.descartados || []), p.id];
  }
  listos = [...programados.filter((p) => !vencidoAutomatico(p, ahora)), ...porAgendar];
  // Por Blotato no hay token de Meta que vigilar.
  if (encendidos.includes("instagram") && viaInstagram(config) !== "blotato") avisarToken(raiz, ahora, config, log);
  if (!listos.length) { log.info("Nada que publicar."); return resumen; }

  // Identidad por red, una vez por corrida: la credencial debe pertenecer a la cuenta o página configurada.
  const identidad = {};
  async function identidadOk(red) {
    if (identidad[red] !== undefined) return identidad[red];
    const cliente = todosClientes[red];
    if (!cliente || typeof cliente.perfil !== "function") { identidad[red] = true; return true; }
    let perfil;
    try { perfil = await cliente.perfil(); }
    catch (err) {
      // Un token invalidado (o la API caída) en una red no aborta la corrida: esa red espera y las demás siguen.
      const detalle = `no se pudo comprobar la identidad de ${NOMBRES_RED[red]} (${ocultarSecretos(err.message)}); no se publica en ${NOMBRES_RED[red]} hasta revisar la credencial (Probar destino)`;
      if (red === "instagram") resumen.identidad = detalle; else resumen.identidadRedes = { ...(resumen.identidadRedes || {}), [red]: detalle };
      log.warn(`Cuenta ${cuenta}: ${detalle}`);
      identidad[red] = false;
      return false;
    }
    let ok = true; let detalle = "";
    if (red === "instagram") {
      const esperado = String(config.marca.usuario).replace(/^@/, "").toLowerCase();
      const usuario = String(perfil.username || "").toLowerCase();
      ok = usuario === esperado && perfil.coincideId !== false;
      detalle = `la credencial pertenece a @${perfil.username || "?"}${perfil.coincideId === false ? " (id numérico distinto al secreto)" : ""}; se esperaba ${config.marca.usuario}`;
      resumen.identidad = ok ? "ok" : detalle;
    } else if (red === "threads") {
      const cx = conexionDe(config, "threads");
      const esperado = String(cx.perfil || "").replace(/^@/, "").toLowerCase();
      const usuario = String(perfil.username || "").toLowerCase();
      ok = perfil.coincideId !== false && (!esperado || usuario === esperado);
      detalle = `la credencial pertenece al perfil @${perfil.username || "?"} (${perfil.id || "?"}); se esperaba ${perfil.coincideId === false ? `el perfil ${cx.usuario || "(sin id)"}` : `@${esperado}`}`;
      resumen.identidadRedes = { ...(resumen.identidadRedes || {}), [red]: ok ? "ok" : detalle };
    } else {
      ok = perfil.coincideId !== false;
      detalle = `la credencial pertenece a la página ${perfil.nombre || "?"} (${perfil.id || "?"}); se esperaba la página ${identificadorDe(config, red) || "(sin id)"}`;
      resumen.identidadRedes = { ...(resumen.identidadRedes || {}), [red]: ok ? "ok" : detalle };
    }
    if (!ok) log.warn(`Cuenta ${cuenta}: identidad de ${NOMBRES_RED[red]} no coincide (${detalle}); no se publica en ${NOMBRES_RED[red]}.`);
    identidad[red] = ok;
    return ok;
  }
  // Cuota de publicación por red (Instagram y Threads la exponen), una consulta por corrida; agotada, la entrega espera.
  const cuotas = {};
  async function hayCuota(red) {
    const cliente = todosClientes[red];
    if (!cliente || typeof cliente.cuota !== "function") return true;
    if (!cuotas[red]) { const q = await cliente.cuota(); cuotas[red] = { ...q, disponibles: q.limite - q.usados }; }
    return cuotas[red].disponibles > 0;
  }
  const clienteImagen = () => Object.values(todosClientes).find((c) => c && typeof c.imagenPublica === "function") || null;
  // Huella del archivo que se sirve en la URL pública (lo que van a leer las redes), una descarga por pieza y corrida.
  const huellaDe = huellaImagenDe || ((url) => descargarHuella(url));
  const huellas = new Map();
  const huellaServida = async (url) => { if (!huellas.has(url)) huellas.set(url, await huellaDe(url)); return huellas.get(url); };

  let abortar = null;
  for (const inicial of listos) {
    if (abortar) { resumen.pospuestos.push(inicial.id); continue; }
    let post = inicial;
    const ruta = `posts/${post.id}.json`;
    // Hora aún por llegar: solo se agenda (Instagram por Blotato); lo demás espera a su hora.
    const agendar = Date.parse(post.programado) > ahora.getTime();
    // Perfil editorial: el reel no tiene adaptador de publicación; se revisa en el panel y espera sin enviarse.
    if (!esPublicable(formatoDe(post))) {
      log.warn(`${post.id}: formato ${formatoDe(post)} sin adaptador de publicación; la pieza espera sin enviarse a ninguna red.`);
      resumen.destinos[post.id] = { formato: "no-publicable" };
      resumen.pospuestos.push(post.id);
      continue;
    }
    // Un carrusel se publica con sus diapositivas renderizadas (entre 2 y 10); sin ellas espera al render.
    if (formatoDe(post) === "carrusel" && !esCarrusel(post)) {
      log.warn(`${post.id}: el carrusel no tiene sus diapositivas renderizadas (entre ${LIMITES_CARRUSEL.min} y ${LIMITES_CARRUSEL.max}); la pieza espera.`);
      resumen.destinos[post.id] = { formato: "carrusel-sin-diapositivas" };
      resumen.pospuestos.push(post.id);
      continue;
    }
    // Un Instagram agendado en Blotato lo vigila vigilarAgendas; con una agenda retirada sin resolver, Instagram espera.
    const redes = agendar ? ["instagram"] : REDES.filter((red) => {
      const d = destinosDe(post)[red];
      if (!["pendiente", "incierto"].includes(d?.estado)) return false;
      if (red === "instagram" && ((d.estado === "pendiente" && esAgenda(d.intento)) || agendasPendientes(post).length)) return false;
      return true;
    });
    if (!redes.length) { resumen.pospuestos.push(post.id); continue; }
    const estadoDestinos = {};
    resumen.destinos[post.id] = estadoDestinos;

    // La imagen (una para todas las redes) debe existir, estar al día y ser pública.
    if (!post.imagen?.url || imagenDesactualizada(post)) {
      log.warn(`${post.id}: la imagen no está lista (falta o está desactualizada); se espera al re-render.`);
      resumen.pospuestos.push(post.id);
      continue;
    }
    const ci = clienteImagen();
    // Todas las imágenes que se publican (la del post o cada diapositiva) deben ser públicas.
    let imagenNoPublica = null;
    if (ci) for (const img of imagenesDe(post)) { if (!(await ci.imagenPublica(img.url))) { imagenNoPublica = img.url; break; } }
    if (imagenNoPublica && agendar) {
      // Aún no es su hora: se agenda cuando la imagen sea pública, sin contar esperas.
      log.info(`${post.id}: la imagen ${imagenNoPublica} aún no es pública; se agenda en una corrida posterior.`);
      resumen.pospuestos.push(post.id);
      continue;
    }
    if (imagenNoPublica) {
      const esperas = (post.esperasImagen || 0) + 1;
      if (esperas >= MAX_ESPERAS_IMAGEN) {
        escribirPost(dir, marcarError(post, { paso: "render", mensaje: `La imagen ${imagenNoPublica} no está disponible públicamente tras ${esperas} intentos` }, iso));
        resumen.errores.push(post.id);
      } else {
        escribirPost(dir, { ...post, esperasImagen: esperas, actualizado: iso });
        resumen.pospuestos.push(post.id);
      }
      log.warn(`${post.id}: imagen aún no pública (intento ${esperas}/${MAX_ESPERAS_IMAGEN}).`);
      continue;
    }
    if (post.esperasImagen) post = { ...post, esperasImagen: 0 };

    const guardarPost = async (mensaje) => {
      escribirPost(dir, post);
      return persist.guardar([ruta], mensaje);
    };
    // Pasos intermedios (id de contenedor, fase enviando) también van al remoto: son la evidencia para reconciliar.
    const persistirIntermedio = async (red, fase) => {
      const g = await guardarPost(`intento (${cuenta}): ${post.id} → ${NOMBRES_RED[red]} ${fase}`);
      if (!g.ok) throw Object.assign(new Error(`no se pudo guardar el intento en el remoto (${g.motivo || "sin detalle"})`), { persistencia: true });
    };
    // Contenedores hijos de un carrusel (Instagram, Threads) o fotos sin publicar (Facebook): se crean en el orden de las
    // diapositivas y se suben al remoto antes de crear el contenedor padre, para reutilizarlos si la corrida se corta.
    async function crearHijos(red, cliente) {
      const hijos = [];
      for (const img of imagenesDe(post)) {
        hijos.push(red === "facebook" ? await cliente.crearContenedor({ imageUrl: img.url }) : await cliente.crearContenedorHijo({ imageUrl: img.url }));
      }
      post = avanzarIntento(post, red, { fase: "contenedor", hijos }, iso);
      await persistirIntermedio(red, "contenedor (hijos)");
      return hijos;
    }
    async function enviar(red, cliente, texto, reanudar) {
      const imageUrl = post.imagen.url;
      const carrusel = esCarrusel(post);
      let contenedorId = reanudar?.contenedorId || null;
      let hijos = reanudar?.hijos || null;
      if (red === "instagram" && cliente.envioEnUnPaso === true) {
        // Blotato: la llamada que crea la publicación ES el envío (post o carrusel en una sola llamada). La fase enviando
        // va al remoto ANTES; el id de seguimiento se sube en cuanto llega (evidencia para reconciliar) y luego se espera
        // la confirmación. Si no llega a tiempo, ErrorIncierto: el destino queda incierto con ese id, nunca se reenvía.
        const reservado = post;
        post = conIntento(avanzarIntento(post, red, { fase: "enviando" }, iso), red, { via: "blotato" });
        try { await persistirIntermedio(red, "enviando"); }
        catch (err) {
          // No se envió nada: el post vuelve a la fase «reservado» (si no, quedaría como un incierto sin id).
          if (err.persistencia) post = reservado;
          throw err;
        }
        const envio = await cliente.enviarPublicacion({ imageUrls: imagenesDe(post).map((i) => i.url), caption: texto });
        post = avanzarIntento(post, red, { fase: "enviando", contenedorId: envio }, iso);
        // Si Blotato recorta el caption a 5 hashtags, queda anotado en el destino (el texto guardado sigue siendo el aprobado).
        const nota = typeof cliente.notaCaption === "function" ? cliente.notaCaption(texto) : null;
        post = conCampoDestino(post, red, { nota: nota ? { mensaje: nota, fecha: iso } : null });
        // Ya se envió: si este guardado falla no se aborta (el resultado se escribe al final igualmente).
        const g = await guardarPost(`intento (${cuenta}): ${post.id} → ${NOMBRES_RED[red]} enviado (${envio})`);
        if (!g.ok) log.warn(`${post.id}: no se pudo subir el id de seguimiento ${envio} de ${NOMBRES_RED[red]} (${g.motivo || "sin detalle"}); se sigue esperando la confirmación.`);
        const r = await cliente.esperarPublicacion(envio);
        return { id: String(r.idMedia), permalink: r.permalink || "" };
      }
      if (red === "instagram") {
        if (!carrusel && typeof cliente.crearContenedor !== "function") {
          // Cliente antiguo de una sola llamada: fase enviando persistida y publicación directa.
          post = avanzarIntento(post, red, { fase: "enviando" }, iso);
          await persistirIntermedio(red, "enviando");
          const r = await cliente.publicarImagen({ imageUrl, caption: texto });
          return { id: r.idMedia, permalink: r.permalink };
        }
        if (!contenedorId) {
          if (carrusel) {
            if (!hijos) hijos = await crearHijos(red, cliente);
            for (const h of hijos) await cliente.esperarContenedor(h);
            contenedorId = await cliente.crearCarrusel({ hijos, caption: texto });
          } else {
            contenedorId = await cliente.crearContenedor({ imageUrl, caption: texto });
          }
          post = avanzarIntento(post, red, { fase: "contenedor", contenedorId, hijos }, iso);
          await persistirIntermedio(red, "contenedor");
          await cliente.esperarContenedor(contenedorId);
        }
        post = avanzarIntento(post, red, { fase: "enviando", contenedorId }, iso);
        await persistirIntermedio(red, "enviando");
        const idMedia = await cliente.publicar(contenedorId);
        return { id: String(idMedia), permalink: typeof cliente.permalink === "function" ? await cliente.permalink(idMedia) : "" };
      }
      if (red === "facebook") {
        if (carrusel) {
          if (!hijos) hijos = await crearHijos(red, cliente);
          post = avanzarIntento(post, red, { fase: "enviando", hijos }, iso);
          await persistirIntermedio(red, "enviando");
          return cliente.publicarContenedor({ hijos, texto });
        }
        if (!contenedorId) {
          contenedorId = await cliente.crearContenedor({ imageUrl });
          post = avanzarIntento(post, red, { fase: "contenedor", contenedorId }, iso);
          await persistirIntermedio(red, "contenedor");
        }
        post = avanzarIntento(post, red, { fase: "enviando", contenedorId }, iso);
        await persistirIntermedio(red, "enviando");
        return cliente.publicarContenedor({ contenedorId, texto });
      }
      if (red === "threads") {
        if (!contenedorId) {
          if (carrusel) {
            if (!hijos) hijos = await crearHijos(red, cliente);
            for (const h of hijos) await cliente.esperarContenedor(h);
            contenedorId = await cliente.crearCarrusel({ hijos, texto });
          } else {
            contenedorId = await cliente.crearContenedor({ imageUrl, texto });
          }
          post = avanzarIntento(post, red, { fase: "contenedor", contenedorId, hijos }, iso);
          await persistirIntermedio(red, "contenedor");
          await cliente.esperarContenedor(contenedorId);
        }
        post = avanzarIntento(post, red, { fase: "enviando", contenedorId }, iso);
        await persistirIntermedio(red, "enviando");
        const r = await cliente.publicarContenedor(contenedorId);
        return { id: String(r.idMedia), permalink: r.permalink || "" };
      }
      throw new Error(`Red sin cliente de publicación: ${red}`);
    }

    for (const red of redes) {
      let d = destinosDe(post)[red];
      if (!encendidos.includes(red)) { estadoDestinos[red] = "en-espera"; continue; }
      const cliente = todosClientes[red];
      if (!cliente) { estadoDestinos[red] = "sin-cliente"; log.warn(`${post.id}: ${NOMBRES_RED[red]} está encendido pero no hay cliente (faltan credenciales); la entrega espera.`); continue; }
      if (!(await identidadOk(red))) { estadoDestinos[red] = "identidad"; continue; }
      // Carrusel: solo en las redes que lo admiten (Facebook queda fuera hasta validarlo con la API real) y dentro de sus límites.
      const admision = validarCarruselPara(post, red);
      if (!admision.ok) {
        estadoDestinos[red] = "carrusel-no-admitido";
        log.warn(`${post.id}: la entrega en ${NOMBRES_RED[red]} espera. ${admision.motivo}`);
        continue;
      }

      // Intento que dejó una corrida interrumpida sin registrar resultado (el remoto conserva la última fase subida):
      // en fase enviando pudo publicarse → incierto, y solo la evidencia decide; en fase contenedor se reutiliza lo creado.
      if (d.estado === "pendiente" && d.intento?.fase === "enviando") {
        post = marcarDestinoIncierto(post, red, { motivo: "la corrida anterior se interrumpió tras enviar sin registrar el resultado" }, iso);
        await guardarPost(`publicar (${cuenta}): ${post.id} ${NOMBRES_RED[red]} incierto tras una corrida interrumpida`);
        d = destinosDe(post)[red];
      }
      // Reconciliación de un intento anterior: incierto, interrumpido antes de enviar, o pendiente tras una decisión manual.
      let reanudarCon = null;
      const previo = d.estado === "incierto" ? d.intento : (d.intento || d.ultimoIntento || null);
      if (previo) {
        let r;
        try { r = await reconciliarDestino({ red, cliente, destino: d, intento: previo, ahora }); }
        catch (err) { estadoDestinos[red] = "incierto"; log.warn(`${post.id}: no se pudo reconciliar ${NOMBRES_RED[red]} (${ocultarSecretos(err.message)}); sigue incierto.`); continue; }
        if (r.resultado === "publicado") {
          post = marcarDestinoPublicado(post, red, r.publicacion, iso);
          await guardarPost(`publicar (${cuenta}): ${post.id} ${NOMBRES_RED[red]} reconciliado con evidencia`);
          estadoDestinos[red] = "publicado";
          log.info(`Reconciliado ${post.id} en ${NOMBRES_RED[red]}: ya estaba publicado (${r.publicacion.permalink || r.publicacion.idPublicacion || r.publicacion.id}).`);
          continue;
        }
        if (r.resultado === "error") {
          // Evidencia de que la red no lo publicó (Blotato: failed): error de destino; Reintentar vuelve a enviar.
          post = marcarDestinoError(post, red, { mensaje: ocultarSecretos(r.mensaje) }, iso);
          await guardarPost(`publicar (${cuenta}): ${post.id} ${NOMBRES_RED[red]} error confirmado al reconciliar`);
          estadoDestinos[red] = "error";
          log.warn(`${post.id}: ${NOMBRES_RED[red]} no se publicó (${ocultarSecretos(r.mensaje)}); queda en error.`);
          continue;
        }
        if (r.resultado === "en-curso") {
          // Blotato aún puede publicar el envío anterior: el destino sigue pendiente (la decisión del operador se conserva
          // para cuando pase el plazo) con una espera que lo explica, y no se envía nada en esta corrida.
          if (d.espera?.motivo !== r.motivo) {
            post = marcarEspera(post, red, { motivo: r.motivo }, iso);
            await guardarPost(`publicar (${cuenta}): ${post.id} ${NOMBRES_RED[red]} en espera (Blotato en curso)`);
          }
          estadoDestinos[red] = "incierto";
          log.warn(`${post.id}: ${NOMBRES_RED[red]} no se reenvía (${r.motivo}).`);
          continue;
        }
        if (r.resultado === "incierto") {
          if (d.estado !== "incierto" || d.intento?.incierto?.motivo !== r.motivo) {
            post = marcarDestinoIncierto(post, red, { motivo: r.motivo }, iso);
            await guardarPost(`publicar (${cuenta}): ${post.id} ${NOMBRES_RED[red]} sigue incierto`);
          }
          estadoDestinos[red] = "incierto";
          log.warn(`${post.id}: ${NOMBRES_RED[red]} sigue incierto (${r.motivo}).`);
          continue;
        }
        if (d.estado === "incierto") {
          // Evidencia de que no salió: vuelve a pendiente (se recuerda el intento) y se persiste antes de reservar.
          post = decidirIncierto(post, red, "pendiente", {}, iso);
          await guardarPost(`publicar (${cuenta}): ${post.id} ${NOMBRES_RED[red]} vuelve a pendiente con evidencia`);
        }
        reanudarCon = r.reanudarCon;
      }

      const dPend = destinosDe(post)[red];
      const texto = dPend.texto ?? proponerVersion(post, red).texto;
      const medida = medirVersion(texto, red);
      if (medida.excede) {
        post = marcarDestinoError(post, red, { mensaje: medida.errores.join(" ") }, iso);
        await guardarPost(`publicar (${cuenta}): ${post.id} ${NOMBRES_RED[red]} error de versión`);
        estadoDestinos[red] = "error";
        continue;
      }
      // La imagen aprobada está vinculada a un archivo estable: se descarga la imagen de la URL pública y solo se envía si
      // su huella es la aprobada. Sin huella aprobada (se aprobó antes de que existiera el archivo) hay que aprobarla.
      if (dPend.aprobado) {
        let motivoEspera = null;
        // Carrusel: una huella aprobada por diapositiva, en su orden; post: la única imagen.
        const imagenes = imagenesDe(post);
        const esperadas = esCarrusel(post) ? (dPend.aprobado.imagenesSha || null) : [dPend.aprobado.imagenSha];
        if (!esperadas || esperadas.length !== imagenes.length || esperadas.some((s) => !s)) motivoEspera = "imagen-sin-aprobar";
        else {
          let noDescargable = null;
          for (let i = 0; i < imagenes.length && !motivoEspera && !noDescargable; i++) {
            const h = await huellaServida(imagenes[i].url);
            if (!h.ok) noDescargable = h;
            else if (h.sha !== esperadas[i]) motivoEspera = "imagen-cambiada";
          }
          if (noDescargable) {
            estadoDestinos[red] = "imagen-no-descargable";
            log.warn(`${post.id}: no se pudo descargar la imagen pública para comprobar que es la aprobada (${noDescargable.motivo || "sin detalle"}); ${NOMBRES_RED[red]} espera.`);
            continue;
          }
        }
        if (motivoEspera) {
          if (dPend.espera?.motivo !== motivoEspera) {
            post = marcarEspera(post, red, { motivo: motivoEspera }, iso);
            await guardarPost(`publicar (${cuenta}): ${post.id} ${NOMBRES_RED[red]} en espera (${motivoEspera})`);
          }
          estadoDestinos[red] = motivoEspera;
          log.warn(`${post.id}: ${motivoEspera === "imagen-cambiada" ? "la imagen servida ya no es la aprobada" : "la imagen no está aprobada"} para ${NOMBRES_RED[red]}; aprueba la imagen actual en el panel antes de publicar.`);
          continue;
        }
      }
      if (!(await hayCuota(red))) {
        estadoDestinos[red] = "cuota";
        log.warn(`Cuota de ${NOMBRES_RED[red]} agotada (${cuotas[red].usados}/${cuotas[red].limite}); ${post.id} espera.`);
        continue;
      }
      if (dryRun) { log.info(`[dry-run] ${agendar ? `Agendaría en Blotato para ${horaLocal(post.programado, config)}` : "Publicaría"} ${post.id} en ${NOMBRES_RED[red]}: ${post.titular}`); estadoDestinos[red] = "dry-run"; continue; }

      // RESERVA: sincronizar, releer y revalidar, escribir el intento y subirlo. Sin reserva remota no hay envío.
      const s = await persist.sincronizar();
      if (!s.ok) {
        abortar = s.conflicto ? `conflicto al sincronizar (${(s.archivos || []).join(", ") || "archivos"})` : `sincronización fallida (${s.motivo || "sin detalle"})`;
        estadoDestinos[red] = "persistencia";
        log.warn(`${post.id}: ${abortar}; no se publica en ${NOMBRES_RED[red]} ni en el resto de esta corrida. Los cambios del operador se conservan.`);
        break;
      }
      const releido = leerPosts(dir, { cuentaPorDefecto: config.cuentaPrincipal || CUENTA_LEGADO, log: { warn: () => {} } }).find((x) => x.id === post.id) || null;
      const configActual = leerConfigActual ? leerConfigActual() : leerConfigDeDisco(raiz, config);
      const dr = releido ? destinosDe(releido)[red] : null;
      const horaOk = releido && (agendar
        ? Date.parse(releido.programado) === Date.parse(post.programado) && Date.parse(releido.programado) > ahora.getTime() + MARGEN_AGENDA_MS && !dr?.intento && !agendasPendientes(releido).length
        : Date.parse(releido.programado) <= ahora.getTime());
      // Nunca dos piezas de la cuenta agendadas en el mismo instante (la agenda se reconoce por instante y texto).
      const ocupante = agendar && releido ? instanteOcupadoPor(leerDeCuenta({ callado: true }), post.id, Date.parse(releido.programado)) : null;
      if (ocupante) {
        estadoDestinos[red] = "en-espera";
        log.info(`${post.id}: la cuenta ya tiene otra pieza (${ocupante}) agendada en Blotato, o retirada sin resolver, en el mismo instante (${horaLocal(releido.programado, config)}); no se agenda (se reintenta en la próxima corrida).`);
        post = { ...releido, esperasImagen: post.esperasImagen ?? releido.esperasImagen };
        continue;
      }
      const sigueListo = releido && releido.estado === "programado" && horaOk
        && dr && dr.estado === "pendiente" && (dr.texto ?? null) === (dPend.texto ?? null)
        && (dr.aprobado?.imagenHash ?? null) === (dPend.aprobado?.imagenHash ?? null) && (dr.aprobado?.imagenSha ?? null) === (dPend.aprobado?.imagenSha ?? null)
        && mismaLista(dr.aprobado?.imagenesSha, dPend.aprobado?.imagenesSha) && mismaLista(imagenesDe(releido).map((i) => i.url), imagenesDe(post).map((i) => i.url))
        && (releido.imagen?.hash ?? null) === (post.imagen?.hash ?? null) && (releido.imagen?.url ?? null) === (post.imagen?.url ?? null)
        && !pausaGeneral(configActual) && destinosEncendidos(configActual).includes(red);
      if (!sigueListo) {
        estadoDestinos[red] = "en-espera";
        log.info(`${post.id}: ${NOMBRES_RED[red]} ya no está listo tras sincronizar (el operador cambió la pieza, la versión, la imagen o los interruptores); no se envía.`);
        if (releido) post = { ...releido, esperasImagen: post.esperasImagen ?? releido.esperasImagen };
        continue;
      }
      post = inicial.esperasImagen ? { ...releido, esperasImagen: 0 } : releido;
      if (agendar) {
        const r = await agendarEnBlotato({ post, red, cliente, texto, n: (dPend.intentosPrevios || 0) + 1 });
        post = r.post;
        if (r.abortar) { abortar = r.abortar; estadoDestinos[red] = "persistencia"; log.warn(`${post.id}: ${abortar}; no se agenda ${NOMBRES_RED[red]} ni se publica el resto de esta corrida.`); break; }
        estadoDestinos[red] = r.estado;
        continue;
      }
      post = reservarDestino(post, red, { n: (dPend.intentosPrevios || 0) + 1 }, iso);
      const g = await guardarPost(`reserva (${cuenta}): ${post.id} → ${NOMBRES_RED[red]}`);
      if (!g.ok) {
        await persist.descartarLocal();
        abortar = `no se pudo subir la reserva (${g.motivo || "sin detalle"})`;
        estadoDestinos[red] = "persistencia";
        log.warn(`${post.id}: ${abortar}; no se publica en ${NOMBRES_RED[red]} ni en el resto de esta corrida.`);
        break;
      }

      // ENVÍO
      try {
        const publicado = await enviar(red, cliente, texto, typeof reanudarCon === "string" ? { contenedorId: reanudarCon } : reanudarCon);
        post = marcarDestinoPublicado(post, red, publicado, iso);
        estadoDestinos[red] = "publicado";
        if (cuotas[red]) cuotas[red].disponibles -= 1;
        log.info(`Publicado ${post.id} en ${NOMBRES_RED[red]}: ${publicado.permalink || publicado.idPublicacion || publicado.id}`);
      } catch (err) {
        if (err.persistencia) {
          abortar = err.message;
          estadoDestinos[red] = "persistencia";
          log.warn(`${post.id}: ${abortar}; se detiene la publicación de esta corrida sin enviar ${NOMBRES_RED[red]}.`);
          escribirPost(dir, post);
          break;
        }
        const mensaje = ocultarSecretos(err.message);
        if (esIncierto(err)) {
          post = marcarDestinoIncierto(post, red, { motivo: mensaje }, iso);
          estadoDestinos[red] = "incierto";
          log.warn(`${post.id}: resultado incierto en ${NOMBRES_RED[red]} (${mensaje}); se reconcilia en la próxima corrida o desde el panel.`);
        } else {
          post = marcarDestinoError(post, red, { mensaje }, iso);
          estadoDestinos[red] = "error";
          log.warn(`${NOMBRES_RED[red]} rechazó ${post.id}: ${mensaje}`);
        }
      }
      await guardarPost(`publicar (${cuenta}): ${post.id} ${NOMBRES_RED[red]} ${estadoDestinos[red]}`);
    }

    if (post.estado === "publicado") resumen.publicados.push(post.id);
    else if (post.estado === "error") resumen.errores.push(post.id);
    else if (Object.values(estadoDestinos).includes("incierto")) resumen.inciertos.push(post.id);
    else if (Object.values(estadoDestinos).includes("agendado")) resumen.agendados = [...(resumen.agendados || []), post.id];
    else resumen.pospuestos.push(post.id);
    if (abortar) break;
  }
  if (abortar) resumen.motivo = "persistencia";
  for (const k of ["publicados", "errores", "inciertos", "pospuestos", "agendados"]) if (resumen[k]) resumen[k] = [...new Set(resumen[k])];
  return resumen;

  // Agenda la pieza en Blotato: reserva y fase «agendando» al remoto ANTES del POST (sin ella no se agenda), y el
  // postSubmissionId (fase «agendado») en cuanto llega. Un corte de red o un 5xx tras el POST deja el destino incierto
  // sin id: nunca se repite (vigilarAgendas lo busca en la agenda de Blotato). Un rechazo claro (4xx) es error de destino.
  async function agendarEnBlotato({ post: original, red, cliente, texto, n }) {
    let post = original;
    const ruta = `posts/${post.id}.json`;
    const guardar = async (mensaje) => { escribirPost(dir, post); return persist.guardar([ruta], mensaje); };
    const hora = new Date(Date.parse(post.programado)).toISOString();
    post = reservarDestino(post, red, { n }, iso);
    post = conIntento(avanzarIntento(post, red, { fase: "agendando" }, iso), red, {
      via: "blotato", hora, huella: huellaAgenda(post, texto), agendaId: null, extracto: String(texto).slice(0, LARGO_EXTRACTO),
    });
    const g = await guardar(`intento (${cuenta}): ${post.id} → ${NOMBRES_RED[red]} agendando`);
    if (!g.ok) {
      // No se agendó nada: la copia local vuelve a como estaba (un «agendando» local parecería una corrida interrumpida).
      await persist.descartarLocal();
      escribirPost(dir, original);
      return { post: original, abortar: `no se pudo subir la fase «agendando» (${g.motivo || "sin detalle"})` };
    }
    let estado;
    try {
      const a = await cliente.agendarPublicacion({ imageUrls: imagenesDe(post).map((i) => i.url), texto, hora });
      // La hora real del agendado es la que devuelve Blotato (scheduledTime del 201); la pedida se guarda si difiere, para
      // no tomarlo por un cambio de hora del operador.
      const horaReal = Number.isNaN(Date.parse(a.hora)) ? hora : new Date(Date.parse(a.hora)).toISOString();
      if (Math.abs(Date.parse(horaReal) - Date.parse(hora)) > 60 * 1000) log.warn(`${post.id}: Blotato agendó para ${horaLocal(horaReal, config)}, una hora distinta de la pedida (${horaLocal(hora, config)}); se vigila a la hora de Blotato.`);
      post = avanzarIntento(post, red, { fase: "agendado", contenedorId: a.postSubmissionId }, iso);
      if (horaReal !== hora) post = conIntento(post, red, { hora: horaReal, horaPedida: hora });
      const nota = typeof cliente.notaCaption === "function" ? cliente.notaCaption(texto) : null;
      post = conCampoDestino(post, red, { nota: nota ? { mensaje: nota, fecha: iso } : null });
      const g2 = await guardar(`intento (${cuenta}): ${post.id} → ${NOMBRES_RED[red]} agendado (${a.postSubmissionId})`);
      if (!g2.ok) log.warn(`${post.id}: no se pudo subir el id de seguimiento ${a.postSubmissionId} del agendado (${g2.motivo || "sin detalle"}); se guarda al final de la pieza.`);
      // Id de la agenda (para cancelarla si el operador cambia la pieza); si no se encuentra ahora, se busca al cancelar.
      let agendaId = null;
      try {
        const encontrada = await cliente.buscarAgenda({ hora: destinosDe(post)[red].intento.hora, extracto: destinosDe(post)[red].intento.extracto });
        if (esAgendaAmbigua(encontrada)) log.warn(`${post.id}: la cuenta tiene varias agendas en Blotato para ${horaLocal(destinosDe(post)[red].intento.hora, config)} con el mismo comienzo de texto (${encontrada.ids.join(", ")}); no se guarda el id de la agenda.`);
        else agendaId = encontrada;
      } catch (err) { log.warn(`${post.id}: no se pudo leer la agenda de Blotato (${ocultarSecretos(err.message)}); se busca cuando haga falta.`); }
      post = conIntento(post, red, { agendaId });
      estado = "agendado";
      log.info(`Agendado ${post.id} en Blotato para ${horaLocal(destinosDe(post)[red].intento.hora, config)}`);
    } catch (err) {
      const mensaje = ocultarSecretos(err.message);
      if (err?.status === 429 && !esIncierto(err)) {
        // Límite de peticiones: Blotato no creó nada. Sin intento ni error (también en el remoto): se agenda en la próxima corrida.
        post = original;
        const g3 = await guardar(`intento (${cuenta}): ${post.id} → ${NOMBRES_RED[red]} sin agendar (Blotato 429)`);
        log.warn(`${post.id}: Blotato pide esperar (429: ${mensaje}); no se agenda ahora y se reintenta en la próxima corrida.${g3.ok ? "" : ` No se pudo subir la vuelta atrás (${g3.motivo || "sin detalle"}): la próxima corrida lo verá «agendando» y lo dejará incierto (nunca dos veces).`}`);
        return { post, estado: "en-espera" };
      }
      if (esIncierto(err)) {
        post = marcarDestinoIncierto(post, red, { motivo: `${mensaje}: pudo quedar agendado en Blotato; no se repite (se busca en su agenda en la próxima corrida, o decide en el panel)` }, iso);
        estado = "incierto";
        log.warn(`${post.id}: resultado incierto al agendar en ${NOMBRES_RED[red]} (${mensaje}).`);
      } else {
        post = marcarDestinoError(post, red, { mensaje }, iso);
        estado = "error";
        log.warn(`Blotato rechazó el agendado de ${post.id}: ${mensaje}`);
      }
    }
    await guardar(`publicar (${cuenta}): ${post.id} ${NOMBRES_RED[red]} ${estado}`);
    return { post, estado };
  }
}

// Id de otra pieza de la cuenta que ocupa el instante `t` en la agenda de Blotato (su Instagram agendado, o una agenda
// retirada que aún bloquea), o null.
function instanteOcupadoPor(posts, id, t) {
  for (const q of posts) {
    if (q.id === id) continue;
    const d = destinosDe(q).instagram;
    if (d && ["pendiente", "incierto"].includes(d.estado) && esAgenda(d.intento) && Date.parse(d.intento.hora) === t) return q.id;
    if (agendasPendientes(q).some((a) => Date.parse(a.hora) === t)) return q.id;
  }
  return null;
}

// Hora de la pieza en la zona de la cuenta, para los avisos: «2026-12-11 12:00 (hora de Panamá)».
function horaLocal(hora, config) {
  const zona = config.zonaHoraria || "America/Panama";
  return `${claveDia(new Date(hora), zona)} ${horaMinutoDeIso(hora, zona)} (${zona === "America/Panama" ? "hora de Panamá" : zona})`;
}

// Vigila los agendados de la cuenta (destino Instagram en fase agendando/agendado y agendas retiradas por el operador).
// Solo llama a la API si hay algo que hacer: cancelar (la pieza cambió, se retiró o la cuenta se apagó, y la hora aún no
// llegó con margen), confirmar (pasada la hora + 5 min) o recuperar un agendado incierto (sin respuesta al agendar).
//   Cancelada (204) → el destino vuelve a pendiente sin intento (si sigue programado, se agenda de nuevo en la misma
//   corrida) o la agenda retirada se quita. No existe / no se encuentra → no se re-agenda: se marca sinAgenda y se
//   comprueba pasada la hora. Error → se deja como está (se reintenta en la próxima corrida).
// Devuelve { abortar } si no pudo sincronizar con el remoto antes de tocar nada.
async function vigilarAgendas({ config, dir, cuenta, ahora, iso, persist, log, dryRun, resumen, apagado, leerDeCuenta, obtenerCliente }) {
  const t = ahora.getTime();
  const horaDe = (it) => Date.parse(it?.hora);
  function accion(it, cancelar) {
    const h = horaDe(it);
    if (Number.isNaN(h)) return null;
    if (cancelar && !it.sinAgenda && t < h - MARGEN_AGENDA_MS) return "cancelar";
    if (t >= h + ESPERA_CONFIRMAR_AGENDA_MS) return "comprobar";
    return null;
  }
  // Motivo por el que el agendado del destino debe cancelarse (null si nada cambió).
  function motivoCambio(post, it) {
    if (apagado) return "la publicación en Instagram está en pausa o apagada";
    if (post.estado !== "programado") return `la pieza ya no está programada (${post.estado})`;
    if (Date.parse(post.programado) !== Date.parse(it.horaPedida ?? it.hora)) return `cambió la hora (ahora ${horaLocal(post.programado, config)})`;
    if (huellaAgenda(post, textoInstagramDe(post)) !== it.huella) return "cambió el texto o la imagen";
    // La pieza cambió de modo que su imagen hay que volver a dibujarla (p. ej. el titular): Blotato publicaría la vieja.
    if (imagenDesactualizada(post)) return "su imagen está por volver a dibujarse";
    return null;
  }
  function tareas(post) {
    const lista = [];
    for (const it of agendasSinResolver(post)) { const a = accion(it, true); if (a) lista.push(a); }
    if ((post.agendasRetiradas || []).some((a) => a?.resultado?.estado === "publicado" && !a.resultado.aplicado)) lista.push("aplicar");
    const d = destinosDe(post).instagram;
    if (d && esAgenda(d.intento)) {
      const it = d.intento;
      if (d.estado === "pendiente" && it.fase === "agendando") lista.push("interrumpido");
      else if (d.estado === "incierto" && it.fase === "agendando" && !it.contenedorId) { if (t < horaDe(it) - MARGEN_AGENDA_MS) lista.push("recuperar"); }
      else if (d.estado === "pendiente" && it.fase === "agendado") { const a = accion(it, Boolean(motivoCambio(post, it))); if (a) lista.push(a); }
    }
    return lista;
  }
  // Lectura sin avisos: los posts ilegibles ya los avisa la lectura principal de PUBLICAR.
  const conTareas = () => leerDeCuenta({ callado: true }).filter((p) => tareas(p).length);
  const pendientes = conTareas();
  if (!pendientes.length) return null;
  if (dryRun) { for (const p of pendientes) log.info(`[dry-run] ${p.id}: agenda de Blotato por vigilar (${tareas(p).join(", ")}); no se toca.`); return null; }
  let cliente = null;
  try { cliente = await obtenerCliente(); }
  catch (err) { log.warn(`Cuenta ${cuenta}: no se pudo crear el cliente de Blotato para vigilar la agenda (${ocultarSecretos(err.message)}); se reintenta en la próxima corrida.`); return null; }
  if (!puedeAgendar(cliente)) { log.warn(`Cuenta ${cuenta}: hay agendados en Blotato por vigilar pero no hay un cliente de Blotato que sepa hacerlo; se reintenta en la próxima corrida.`); return null; }
  const s = await persist.sincronizar();
  if (!s.ok) return { abortar: s.conflicto ? `conflicto al sincronizar (${(s.archivos || []).join(", ") || "archivos"})` : `sincronización fallida (${s.motivo || "sin detalle"})` };

  const anotar = (k, id) => { resumen[k] = [...(resumen[k] || []), id]; };
  async function cancelar(it) {
    const id = it.agendaId || await cliente.buscarAgenda({ hora: it.hora, extracto: it.extracto || null });
    if (esAgendaAmbigua(id)) return { resultado: "ambigua", id: null, ids: id.ids };
    if (!id) return { resultado: "no-existe", id: null };
    return { resultado: await cliente.cancelarAgenda(id), id: String(id) };
  }
  async function evidencia(it, texto) {
    if (it.contenedorId) {
      const e = await cliente.estadoContenedor(it.contenedorId);
      if (e.estado === "PUBLISHED") return { estado: "publicado", url: e.permalink || "" };
      if (e.estado === "ERROR") return { estado: "fallido", mensaje: e.detalle || "sin detalle" };
    }
    return cliente.buscarPublicado({ hora: it.hora, texto: it.extracto || texto });
  }

  // Tras sincronizar se relee: lo que el operador cambió entre medias cuenta.
  for (const inicial of conTareas()) {
    let post = inicial;
    const ruta = `posts/${post.id}.json`;
    const guardar = async (mensaje) => {
      escribirPost(dir, post);
      const g = await persist.guardar([ruta], mensaje);
      if (!g.ok) log.warn(`${post.id}: no se pudo subir «${mensaje}» al remoto (${g.motivo || "sin detalle"}).`);
      return g;
    };
    try {
      // 1. Agendas retiradas por el operador: se cancelan; pasada la hora, se comprueba si salieron. Si salieron (o no se
      // sabe), la verdad manda sobre lo que el operador hizo después: Instagram pasa a publicado con su enlace (o a incierto).
      const retiradas = Array.isArray(post.agendasRetiradas) ? post.agendasRetiradas.map((a) => ({ ...a })) : [];
      let cambio = false;
      const resueltas = []; // { i, estado: "publicado" | "incierto", url, motivo }
      for (let i = 0; i < retiradas.length; i++) {
        const it = retiradas[i];
        if (!it) continue;
        if (it.resultado) {
          if (it.resultado.estado === "publicado" && !it.resultado.aplicado) resueltas.push({ i, estado: "publicado", url: it.resultado.url || "" });
          continue;
        }
        const a = accion(it, true);
        if (a === "cancelar") {
          const r = await cancelar(it);
          cambio = true;
          if (r.resultado === "cancelada") { retiradas[i] = null; log.info(`${post.id}: agenda de Blotato ${r.id} cancelada (el operador retiró la pieza de Instagram).`); }
          else if (r.resultado === "ambigua") {
            retiradas[i] = { ...it, sinAgenda: true };
            resueltas.push({ i, estado: "incierto", motivo: `hay varias agendas de la cuenta en Blotato para ${horaLocal(it.hora, config)} con el mismo comienzo de texto y no se sabe cuál es la retirada; no se cancela ninguna. Revisa la agenda de Blotato y decide` });
          } else { retiradas[i] = { ...it, sinAgenda: true }; log.warn(`${post.id}: no se pudo cancelar la agenda retirada en Blotato (no la encuentra); se comprueba pasada su hora (${horaLocal(it.hora, config)}).`); }
        } else if (a === "comprobar") {
          const b = await evidencia(it, "");
          if (b?.estado === "fallido") { retiradas[i] = null; cambio = true; log.info(`${post.id}: la agenda retirada no se publicó (Blotato: ${b.mensaje}).`); }
          else if (b?.estado === "publicado") resueltas.push({ i, estado: "publicado", url: b.url || "" });
          else if (t >= horaDe(it) + PLAZO_INCIERTO_AGENDA_MS) {
            resueltas.push({ i, estado: "incierto", motivo: `no se pudo cancelar ni confirmar la versión agendada que se había retirado (${it.contenedorId || "sin id"}, ${horaLocal(it.hora, config)}); comprueba Instagram y decide` });
          }
        }
      }
      if (cambio || resueltas.length) {
        for (const r of resueltas) {
          const it = retiradas[r.i];
          retiradas[r.i] = { ...it, resultado: { estado: r.estado, url: r.estado === "publicado" ? (r.url || null) : null, fecha: it.resultado?.fecha || iso, ...(r.motivo ? { motivo: r.motivo } : {}), ...(r.estado === "publicado" ? { aplicado: true } : {}) } };
        }
        const quedan = retiradas.filter(Boolean);
        const { agendasRetiradas: _viejas, ...sin } = post;
        post = quedan.length ? { ...sin, agendasRetiradas: quedan, actualizado: iso } : { ...sin, actualizado: iso };
        for (const r of resueltas) {
          const it = retiradas[r.i];
          const antes = destinosDe(post).instagram?.estado ?? "sin destino";
          post = aplicarResultadoAgenda(post, it, r, iso);
          if (r.estado === "publicado") {
            log.warn(`${post.id}: Blotato publicó la versión agendada que se había retirado (${r.url || it.contenedorId || "sin enlace"}); Instagram pasa de ${antes} a publicado con ese enlace (no se vuelve a enviar).`);
            if (post.estado === "publicado") anotar("publicados", post.id);
          } else {
            log.warn(`${post.id}: ${r.motivo}; Instagram queda incierto (no se envía ni se agenda hasta que decidas en el panel).`);
            anotar("inciertos", post.id);
          }
        }
        await guardar(`agenda (${cuenta}): ${post.id} → agendas retiradas de Blotato revisadas`);
      }

      // 2. El agendado del destino Instagram.
      let d = destinosDe(post).instagram;
      if (!d || !esAgenda(d.intento)) continue;
      if (d.estado === "pendiente" && d.intento.fase === "agendando") {
        post = marcarDestinoIncierto(post, "instagram", { motivo: "la corrida anterior se interrumpió tras pedir el agendado a Blotato sin registrar el resultado; no se repite" }, iso);
        await guardar(`publicar (${cuenta}): ${post.id} Instagram incierto tras una corrida interrumpida (agendando)`);
        d = destinosDe(post).instagram;
      }
      const it = d.intento;
      const h = horaDe(it);
      if (d.estado === "incierto" && it.fase === "agendando" && !it.contenedorId) {
        if (!(t < h - MARGEN_AGENDA_MS)) { anotar("inciertos", post.id); continue; }
        const id = await cliente.buscarAgenda({ hora: it.hora, extracto: it.extracto || null });
        if (esAgendaAmbigua(id)) { anotar("inciertos", post.id); log.warn(`${post.id}: el agendado sigue incierto (varias agendas de la cuenta en Blotato para ${horaLocal(it.hora, config)} con el mismo texto: ${id.ids.join(", ")}); no se repite.`); continue; }
        if (!id) { anotar("inciertos", post.id); log.warn(`${post.id}: el agendado sigue incierto (no aparece en la agenda de Blotato); no se repite.`); continue; }
        const { incierto: _incierto, ...limpio } = it;
        post = sincronizarLegado({ ...post, destinos: { ...destinosDe(post), instagram: { ...d, estado: "pendiente", intento: { ...limpio, fase: "agendado", agendaId: String(id), actualizado: iso } } }, actualizado: iso }, iso);
        await guardar(`agenda (${cuenta}): ${post.id} → Instagram agendado (encontrado en la agenda de Blotato)`);
        log.info(`${post.id}: el agendado incierto está en la agenda de Blotato (${id}); vuelve a agendado.`);
        d = destinosDe(post).instagram;
      }
      if (d.estado !== "pendiente" || d.intento?.fase !== "agendado") continue;
      const motivo = motivoCambio(post, d.intento);
      const a = accion(d.intento, Boolean(motivo));
      if (a === "cancelar") {
        const r = await cancelar(d.intento);
        if (r.resultado === "cancelada") {
          post = sincronizarLegado({ ...conCampoDestino(post, "instagram", { intento: null, espera: null }), actualizado: iso }, iso);
          await guardar(`agenda (${cuenta}): ${post.id} → agenda de Instagram cancelada en Blotato`);
          const vuelve = post.estado === "programado" && !apagado;
          log[apagado ? "warn" : "info"](`${post.id}: agenda de Blotato ${r.id} cancelada porque ${motivo}; ${vuelve ? "se agenda de nuevo" : "Instagram vuelve a pendiente"}.`);
        } else if (r.resultado === "ambigua") {
          const motivoAmbigua = `${motivo}, pero hay varias agendas de la cuenta en Blotato para ${horaLocal(it.hora, config)} con el mismo comienzo de texto (${r.ids.join(", ")}) y no se sabe cuál es la de esta pieza; no se cancela ninguna. Revisa la agenda de Blotato y decide en el panel`;
          post = marcarDestinoIncierto(conIntento(post, "instagram", { sinAgenda: true }), "instagram", { motivo: motivoAmbigua }, iso);
          await guardar(`agenda (${cuenta}): ${post.id} → Instagram incierto (agenda de Blotato ambigua)`);
          anotar("inciertos", post.id);
          log.warn(`${post.id}: ${motivoAmbigua}.`);
        } else {
          post = sincronizarLegado({ ...conIntento(post, "instagram", { sinAgenda: true, actualizado: iso }), actualizado: iso }, iso);
          await guardar(`agenda (${cuenta}): ${post.id} → Instagram: la agenda de Blotato no se pudo cancelar`);
          log.warn(`${post.id}: ${motivo}, pero Blotato no encuentra su agenda para cancelarla; no se agenda de nuevo y se comprueba pasada su hora (${horaLocal(it.hora, config)}).`);
        }
      } else if (a === "comprobar") {
        const b = await evidencia(d.intento, textoInstagramDe(post));
        if (b?.estado === "publicado") {
          post = marcarDestinoPublicado(post, "instagram", { id: d.intento.contenedorId || "blotato", permalink: b.url || "" }, iso);
          await guardar(`publicar (${cuenta}): ${post.id} Instagram publicado (agenda de Blotato)`);
          anotar("publicados", post.id);
          log.info(`Publicado ${post.id} en Instagram por la agenda de Blotato: ${b.url || d.intento.contenedorId}`);
        } else if (b?.estado === "fallido") {
          post = marcarDestinoError(post, "instagram", { mensaje: ocultarSecretos(`Blotato no pudo publicar en Instagram: ${b.mensaje || "sin detalle"}`) }, iso);
          await guardar(`publicar (${cuenta}): ${post.id} Instagram error (agenda de Blotato)`);
          anotar("errores", post.id);
          log.warn(`${post.id}: Blotato no pudo publicar el agendado en Instagram (${b.mensaje}).`);
        } else if (t >= h + PLAZO_INCIERTO_AGENDA_MS) {
          post = marcarDestinoIncierto(post, "instagram", { motivo: `Blotato no confirma la publicación agendada ${d.intento.contenedorId || "(sin id)"} para ${horaLocal(it.hora, config)} ni aparece en su lista de publicaciones 2 h después; comprueba la cuenta de Instagram y decide en el panel (no se reenvía solo)` }, iso);
          await guardar(`publicar (${cuenta}): ${post.id} Instagram incierto (agenda de Blotato sin confirmar)`);
          anotar("inciertos", post.id);
          log.warn(`${post.id}: el agendado en Blotato no se confirma 2 h después de su hora; queda incierto para el operador.`);
        }
      }
    } catch (err) {
      log.warn(`${post.id}: no se pudo vigilar su agenda en Blotato (${ocultarSecretos(err.message)}); se deja como está y se reintenta en la próxima corrida.`);
    }
  }
  return null;
}

// Cliente de Instagram de una cuenta según su vía: Blotato (instagram.via = "blotato", solo con la clave de Blotato) o la
// Graph API (token e id). En dry-run sin la credencial devuelve un cliente falso que nunca publica.
export function clienteInstagramDe(config, secretos, { dryRun = false, porCuenta = false, env = process.env } = {}) {
  const blotato = viaInstagram(config) === "blotato";
  const nombre = blotato ? nombreClaveBlotato(config, { porCuenta }) : nombresDeSecretos(config, { porCuenta }).token;
  if (dryRun && !secretos && !String(env?.[nombre] ?? "").trim()) {
    return { cuota: async () => ({ usados: 0, limite: 100 }), imagenPublica: async () => true, publicarImagen: async () => { throw new Error("no aplica en dry-run"); } };
  }
  const s = secretos || leerSecretos(config, env, { porCuenta });
  if (blotato) return crearClienteBlotato({ clave: s.clave, cuentaId: config.blotato?.cuentaId, usuarioEsperado: config.marca?.usuario });
  return crearClienteInstagram({ token: s.token, usuarioId: s.usuarioId, apiVersion: config.instagram.apiVersion });
}

// Ejecuta PUBLICAR para cada cuenta activa. `igDe(config, secretos)` crea el cliente de Instagram; `clientesDe(config, red,
// secretos)` el de cada red nueva, solo con los secretos de esa red; `persistenciaDe(config)` la persistencia remota.
// Un fallo en una cuenta se registra y no detiene a las demás. `soloCuenta`/`porCuenta`: job por cuenta de los workflows.
export async function publicarCuentas({ configuracion, raiz = process.cwd(), ahora = new Date(), log = console, dryRun = false, igDe, clientesDe = null, persistenciaDe = null, huellaImagenDe = null, soloCuenta = null, porCuenta = false, env = null }) {
  const resultados = {};
  for (const e of configuracion.errores || []) {
    if (soloCuenta && e.cuenta !== soloCuenta) continue;
    resultados[e.cuenta] = { error: e.mensaje };
    (log.error || log.warn)(`Cuenta ${e.cuenta}: configuración inválida, se omite (${e.mensaje}).`);
  }
  for (const config of configuracion.cuentas) {
    if (soloCuenta && config.cuenta !== soloCuenta) continue;
    if (config.archivada) {
      // Archivada: no publica ni agenda; sus agendados en Blotato se siguen vigilando (o se avisa si su vía ya no es Blotato).
      log.info(`Cuenta ${config.cuenta}: archivada, se omite (su cola se conserva; solo se vigilan sus agendados en Blotato).`);
      let r = { publicados: [], errores: [], pospuestos: [], motivo: "archivada" };
      try {
        const clienteAgenda = viaInstagram(config) === "blotato" ? async () => igDe(config, env ? leerSecretos(config, env, { porCuenta }) : null) : null;
        r = { ...r, ...(await ejecutarPublicar({ config, raiz, ahora, persistencia: persistenciaDe ? persistenciaDe(config) : null, clienteAgenda, log, dryRun })), motivo: "archivada" };
      } catch (err) {
        (log.error || log.warn)(`Cuenta ${config.cuenta}: no se pudieron vigilar sus agendados en Blotato (${ocultarSecretos(err.message)}).`);
      }
      resultados[config.cuenta] = r;
      continue;
    }
    if (!porCuenta && origenDeSecretos(config) === "entorno") {
      resultados[config.cuenta] = { publicados: [], errores: [], pospuestos: [], motivo: "entorno-requiere-job-por-cuenta" };
      log.warn(`Cuenta ${config.cuenta}: sus credenciales viven en el Environment cuenta-${config.cuenta}; solo se procesa en el job por cuenta (--cuenta ${config.cuenta} --por-cuenta). Se omite aquí y su cola se conserva.`);
      continue;
    }
    const credenciales = describirCredenciales(config, { porCuenta });
    log.info(`Cuenta ${config.cuenta}: credenciales · ${credenciales}`);
    try {
      const encendidos = pausaGeneral(config) ? [] : destinosEncendidos(config);
      let ig = null;
      const clientes = {};
      if (encendidos.includes("instagram")) {
        const secretos = env ? leerSecretos(config, env, { porCuenta }) : null;
        ig = await igDe(config, secretos);
      }
      for (const red of REDES_CONEXION) {
        if (!encendidos.includes(red) || !clientesDe) continue;
        const secretos = env ? leerSecretosDeRed(config, red, env) : null;
        clientes[red] = await clientesDe(config, red, secretos);
      }
      const persistencia = persistenciaDe ? persistenciaDe(config) : null;
      // Con Instagram apagado o en pausa, el cliente de Blotato solo se crea si hay agendados que cancelar.
      const clienteAgenda = !encendidos.includes("instagram") && viaInstagram(config) === "blotato"
        ? async () => igDe(config, env ? leerSecretos(config, env, { porCuenta }) : null) : null;
      resultados[config.cuenta] = { ...(await ejecutarPublicar({ config, raiz, ahora, ig, clientes, persistencia, huellaImagenDe, clienteAgenda, log, dryRun })), credenciales };
    } catch (err) {
      const mensaje = ocultarSecretos(err.message);
      resultados[config.cuenta] = { error: mensaje };
      (log.error || log.warn)(`Cuenta ${config.cuenta}: falló PUBLICAR (${mensaje}); se continúa con las demás.`);
    }
  }
  return { resultados };
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const porCuenta = process.argv.includes("--por-cuenta");
  const i = process.argv.indexOf("--cuenta");
  const soloCuenta = i >= 0 ? String(process.argv[i + 1] || "").trim() || null : null;
  const configuracion = cargarConfiguracion();
  const igDe = (config, secretos) => clienteInstagramDe(config, secretos, { dryRun, porCuenta, env: process.env });
  const clientesDe = (config, red, secretos) => {
    if (dryRun && !secretos) return { imagenPublica: async () => true };
    if (red === "facebook") return crearClienteFacebook({ token: secretos.token, paginaId: identificadorDe(config, "facebook"), apiVersion: config.instagram.apiVersion });
    if (red === "threads") return crearClienteThreads({ token: secretos.token, usuarioId: identificadorDe(config, "threads") });
    throw new Error(`Red sin cliente: ${red}`);
  };
  const persistenciaDe = () => (dryRun ? persistenciaLocal() : crearPersistenciaGit({ raiz: process.cwd(), log: console }));
  const r = await publicarCuentas({ configuracion, dryRun, igDe, clientesDe, persistenciaDe, soloCuenta, porCuenta, env: dryRun ? null : process.env });
  console.log(`Listo: ${resumirResultados(r.resultados, (x) => `${x.publicados.length} publicados, ${(x.agendados || []).length} agendados, ${x.errores.length} con error, ${(x.inciertos || []).length} inciertos, ${x.pospuestos.length} pospuestos`)}${dryRun ? " [dry-run]" : ""}.`);
  anotarFallos(r.resultados, "PUBLICAR");
  if (todasFallaron(r.resultados)) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(`Error en publicar: ${ocultarSecretos(err.message)}`); process.exit(1); });
}
