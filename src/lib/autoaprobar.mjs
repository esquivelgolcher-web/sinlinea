// Aprobación automática por cuenta (automatico.aprobar): un post que se dibujó bien no espera al operador; se programa
// en la siguiente franja libre de la cuenta. Solo vale si la publicación está de verdad encendida para esa cuenta.
// Este módulo es el único que escribe el campo `aprobacion` de un post.
import { aprobar } from "./estados.mjs";
import { siguienteFranjaLibre } from "./franjas.mjs";

// Encendida solo con aprobar y publicar en true, sin pausa general y con la cuenta sin archivar (el mismo campo
// `archivada` con que publicarCuentas y generarCuentas se saltan una cuenta).
export function aprobacionAutomaticaActiva(config) {
  const a = config?.automatico || {};
  return a.aprobar === true && a.publicar === true && a.pausa !== true && !config?.archivada;
}

// Programa el post en la siguiente franja libre. `ocupadas`: las horas ya programadas de la cuenta, incluidas las de
// esta misma corrida. Lanza si no hay franja libre (quien llama deja el post en borrador).
export function programarAutomatico(post, { config, ocupadas = [], ahora }) {
  const ahoraIso = ahora.toISOString();
  const hora = siguienteFranjaLibre({ franjas: config.franjas || [], ocupadas, ahora, zonaHoraria: config.zonaHoraria });
  return { ...aprobar(post, hora, ahoraIso), aprobacion: { modo: "automatico", fecha: ahoraIso } };
}
