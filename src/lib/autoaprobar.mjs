// Aprobación automática por cuenta (automatico.aprobar): un post que se dibujó bien no espera al operador; se programa
// en la siguiente franja libre de la cuenta. Solo vale si la publicación está de verdad encendida para esa cuenta.
// Reglas del campo `aprobacion`:
// - Solo programarAutomatico lo escribe. Toda acción manual sobre la cola lo quita: quitarDeCola (estados.mjs),
//   quitarDeColaDestinos y aprobarDestinos (destinos.mjs). Un post aprobado o re-programado a mano ya no es automático.
// - El post automático no lleva `destinos`: sale por la ruta heredada, solo Instagram (destinosDe deriva ese destino).
import { aprobar } from "./estados.mjs";
import { siguienteFranjaLibre } from "./franjas.mjs";

// Encendida solo con aprobar y publicar en true, sin pausa general y con la cuenta sin archivar (el mismo campo
// `archivada` con que publicarCuentas y generarCuentas se saltan una cuenta).
export function aprobacionAutomaticaActiva(config) {
  const a = config?.automatico || {};
  return a.aprobar === true && a.publicar === true && a.pausa !== true && !config?.archivada;
}

// Solo se programa solo un borrador con su imagen y sin revisión pendiente (p. ej. un carrusel cuyas diapositivas no
// se pudieron dibujar): lo marcado para revisar se queda en borrador para el operador.
export function programable(post) {
  return post?.estado === "borrador" && Boolean(post.imagen) && post.revision?.estado !== "pendiente";
}

// Franjas de la glosa (glosas.franjas, subconjunto de franjas): con la aprobación automática y las glosas activas, esas
// horas son solo de la glosa y las demás de las noticias (y de todo lo que no es glosa). null si no hay reserva.
export function franjasReservadasGlosa(config) {
  const g = config?.glosas;
  if (!aprobacionAutomaticaActiva(config) || g?.activo !== true || !Array.isArray(g.franjas) || !g.franjas.length) return null;
  return g.franjas;
}

// Las franjas que puede usar una pieza: "glosa" o "pieza" (todo lo demás). Sin reserva, todas.
export function franjasPara(config, tipo = "pieza") {
  const todas = config?.franjas || [];
  const reservadas = franjasReservadasGlosa(config);
  if (!reservadas) return todas;
  return todas.filter((h) => reservadas.includes(h) === (tipo === "glosa"));
}

const tipoDe = (post) => (post?.formato === "glosa" ? "glosa" : "pieza");

// Programa el post en la siguiente franja libre que le corresponde (franjasPara). `ocupadas`: las horas ya programadas
// de la cuenta, incluidas las de esta misma corrida. Lanza si no hay franja libre (quien llama deja el post en borrador).
export function programarAutomatico(post, { config, ocupadas = [], ahora }) {
  const ahoraIso = ahora.toISOString();
  const hora = siguienteFranjaLibre({ franjas: franjasPara(config, tipoDe(post)), ocupadas, ahora, zonaHoraria: config.zonaHoraria });
  return { ...aprobar(post, hora, ahoraIso), aprobacion: { modo: "automatico", fecha: ahoraIso } };
}

// Ventana de generación (noticia fresca): con la aprobación automática, cada corrida crea como mucho tantas piezas
// (noticias y glosa juntas) como franjas libres empiecen en las próximas VENTANA_GENERACION_HORAS horas, con el mismo
// margen con que se programa (siguienteFranjaLibre). Así no se escribe por la madrugada lo que sale por la tarde.
// 3,5 h: con la corrida a las :20 cada 3 horas, la de las 16:20 (Panamá) alcanza también la franja de 19:30.
export const VENTANA_GENERACION_HORAS = 3.5;

// Ventana de la cuenta: generar.ventanaHoras si la declara (Sin Línea: 12 h, porque GitHub corre Generar pocas veces al
// día y Blotato publica cada pieza a su hora); si no, VENTANA_GENERACION_HORAS.
export function ventanaGeneracionHoras(config) {
  const v = config?.generar?.ventanaHoras;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : VENTANA_GENERACION_HORAS;
}

// Las franjas libres (en orden) que empiezan dentro de las próximas `horas` horas desde `ahora` (por defecto, la ventana
// de la cuenta), solo entre las que corresponden a `tipo` ("glosa" o "pieza", ver franjasPara). `ocupadas` no se toca.
export function franjasLibresProximas({ config, ocupadas = [], ahora, horas = ventanaGeneracionHoras(config), tipo = "pieza" }) {
  const franjas = franjasPara(config, tipo);
  const limite = ahora.getTime() + horas * 3600000;
  const tomadas = [...ocupadas];
  const libres = [];
  for (;;) {
    let hora;
    try {
      hora = siguienteFranjaLibre({ franjas, ocupadas: tomadas, ahora, zonaHoraria: config.zonaHoraria });
    } catch {
      break; // sin franjas en los próximos días
    }
    if (Date.parse(hora) > limite) break;
    libres.push(hora);
    tomadas.push(hora);
  }
  return libres;
}

// Freno de noticia vieja: horas de retraso tras la hora programada a partir de las cuales un automático ya no se publica.
export const HORAS_FRENO_AUTOMATICO = 3;

// Solo los aprobados por la máquina y aún en cola; lo aprobado a mano conserva su comportamiento (sale tarde si hace falta).
// Nunca descarta un post con algún destino ya tocado (publicado, incierto, con intento): perdería la evidencia para
// reconciliar o dejaría un descartado junto a un destino publicado.
export function vencidoAutomatico(post, ahora, horas = HORAS_FRENO_AUTOMATICO) {
  const tocado = Object.values(post?.destinos || {}).some((d) => d && (d.estado !== "pendiente" || (d.intento ?? null) !== null));
  return !tocado && post?.aprobacion?.modo === "automatico" && post.estado === "programado"
    && ahora.getTime() - Date.parse(post.programado) > horas * 3600000;
}
