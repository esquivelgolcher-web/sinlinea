// LIMPIAR-COLA: descarta la cola vieja de una cuenta (borradores y programados) antes de encender la publicación.
// Uso: node src/limpiar-cola.mjs --cuenta sinlinea [--aplicar]   (sin --aplicar solo lista lo que haría)
// Solo lee la cola viva (posts/*.json): lo archivado en posts/archivo ya está en estado final. No borra archivos.
import { pathToFileURL } from "node:url";
import { leerPosts, escribirPost } from "./lib/posts.mjs";
import { quitarDeCola, descartar } from "./lib/estados.mjs";
import { quitarDeColaDestinos } from "./lib/destinos.mjs";

export const MOTIVO_LIMPIEZA = "limpieza-2026-12-10";

// Igual que «Quitar de la cola» del panel: con destinos se quitan las entregas pendientes y se conservan las publicadas
// u omitidas. Si no queda ninguna entrega activa (solo omitidas), la pieza vuelve a borrador para poder descartarla.
function sacarDeCola(p, iso) {
  if (!p.destinos) return quitarDeCola(p, iso);
  const libre = quitarDeColaDestinos(p, iso);
  return libre.estado === "programado" ? { ...libre, estado: "borrador", programado: null } : libre;
}

export async function limpiarCola({ dir = "posts", cuenta, ahora = new Date(), aplicar = false, log = console }) {
  if (!cuenta) throw new Error("Falta la cuenta (--cuenta <id>)");
  const iso = ahora.toISOString();
  const descartados = [];
  const quitados = [];
  const saltados = [];
  for (const p of leerPosts(dir, { log })) {
    if (p.cuenta !== cuenta || !["borrador", "programado"].includes(p.estado)) continue;
    let libre = p;
    if (p.estado === "programado") {
      try { libre = sacarDeCola(p, iso); } catch (err) {
        // Una entrega incierta se decide a mano (publicar la reconcilia): no se toca.
        log.warn(`Saltado: ${p.id} (${err.message})`);
        saltados.push(p.id);
        continue;
      }
    }
    if (!["borrador", "error"].includes(libre.estado)) {
      // Con una entrega ya publicada la pieza no se descarta: solo pierde lo pendiente para que nada viejo salga.
      if (aplicar) escribirPost(dir, libre);
      log.info(`${aplicar ? "Quitado de la cola" : "Quitaría de la cola"}: ${p.id} (queda ${libre.estado})`);
      quitados.push(p.id);
      continue;
    }
    if (aplicar) escribirPost(dir, { ...descartar(libre, iso), descarte: { motivo: MOTIVO_LIMPIEZA, fecha: iso } });
    log.info(`${aplicar ? "Descartado" : "Descartaría"}: ${p.id} (${p.estado})`);
    descartados.push(p.id);
  }
  log.info(`${descartados.length} post(s) de ${cuenta} ${aplicar ? "descartados" : "por descartar (usa --aplicar)"}`
    + `${quitados.length ? `, ${quitados.length} solo quitado(s) de la cola` : ""}${saltados.length ? `, ${saltados.length} saltado(s)` : ""}.`);
  return { descartados, quitados, saltados };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const i = process.argv.indexOf("--cuenta");
  const cuenta = i >= 0 ? process.argv[i + 1] : null;
  try {
    await limpiarCola({ cuenta, aplicar: process.argv.includes("--aplicar") });
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
