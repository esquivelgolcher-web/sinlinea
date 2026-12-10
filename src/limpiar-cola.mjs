// LIMPIAR-COLA: descarta la cola vieja de una cuenta (borradores y programados) antes de encender la publicación.
// Uso: node src/limpiar-cola.mjs --cuenta sinlinea [--aplicar]   (sin --aplicar solo lista lo que haría)
// Solo lee la cola viva (posts/*.json): lo archivado en posts/archivo ya está en estado final. No borra archivos.
import { pathToFileURL } from "node:url";
import { leerPosts, escribirPost } from "./lib/posts.mjs";
import { quitarDeCola, descartar } from "./lib/estados.mjs";

export const MOTIVO_LIMPIEZA = "limpieza-2026-12-10";

export async function limpiarCola({ dir = "posts", cuenta, ahora = new Date(), aplicar = false, log = console }) {
  if (!cuenta) throw new Error("Falta la cuenta (--cuenta <id>)");
  const iso = ahora.toISOString();
  const descartados = [];
  for (const p of leerPosts(dir, { log })) {
    if (p.cuenta !== cuenta || !["borrador", "programado"].includes(p.estado)) continue;
    if (aplicar) {
      const libre = p.estado === "programado" ? quitarDeCola(p, iso) : p;
      escribirPost(dir, { ...descartar(libre, iso), descarte: { motivo: MOTIVO_LIMPIEZA, fecha: iso } });
    }
    log.info(`${aplicar ? "Descartado" : "Descartaría"}: ${p.id} (${p.estado})`);
    descartados.push(p.id);
  }
  log.info(`${descartados.length} post(s) de ${cuenta} ${aplicar ? "descartados" : "por descartar (usa --aplicar)"}.`);
  return { descartados };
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
