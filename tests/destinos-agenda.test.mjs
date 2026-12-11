// Agenda en Blotato y acciones del operador: el agendado vive en el intento del destino Instagram (fase "agendado").
// Una acción del panel que quitaría ese intento (quitar de la cola, omitir, aprobar de nuevo sin Instagram, decidir un
// incierto antes de su hora) lo guarda en post.agendasRetiradas para que PUBLICAR cancele la agenda en Blotato: si no,
// Blotato publicaría algo que el operador retiró.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  FASES_INTENTO, FASES_AGENDA, esAgenda, aprobarDestinos, quitarDeColaDestinos, omitirDestino, decidirIncierto, reservarDestino, avanzarIntento,
  marcarDestinoIncierto, destinosDe, agendasPendientes,
} from "../src/lib/destinos.mjs";
import { validarPost } from "../src/lib/posts.mjs";
import { hashImagen, descartar } from "../src/lib/estados.mjs";

const base = JSON.parse(fs.readFileSync("tests/fixtures/post-ejemplo.json", "utf8"));
const iso = "2026-12-11T12:00:00.000Z";
const HORA = "2026-12-11T17:00:00.000Z";
const conImagen = (p) => ({ ...p, imagen: { ruta: `public/img/${p.id}.jpg`, url: `https://u.github.io/sinlinea/img/${p.id}.jpg`, hash: hashImagen(p, 1), version: 1, renderizada: iso } });
const versiones = { instagram: "Texto IG\n\nFuente: La Prensa", facebook: "Texto FB\n\nFuente: La Prensa" };
function agendado({ redes = versiones } = {}) {
  let p = aprobarDestinos(conImagen(base), "2026-12-11T12:00:00-05:00", { versiones: redes, imagenSha: "sha" }, iso);
  p = reservarDestino(p, "instagram", {}, iso);
  p = avanzarIntento(p, "instagram", { fase: "agendado", contenedorId: "ps-1" }, iso);
  const d = destinosDe(p);
  d.instagram.intento = { ...d.instagram.intento, via: "blotato", hora: HORA, huella: "h1", agendaId: "8307575" };
  return { ...p, destinos: d };
}

test("(agenda) las fases agendando y agendado son fases de intento válidas (validarPost las acepta) y esAgenda las reconoce", () => {
  assert.deepEqual(FASES_AGENDA, ["agendando", "agendado"]);
  for (const f of FASES_AGENDA) assert.ok(FASES_INTENTO.includes(f));
  const p = agendado();
  assert.doesNotThrow(() => validarPost(p));
  assert.equal(p.estado, "programado", "mientras está agendado el post sigue programado (el panel no cambia)");
  assert.equal(esAgenda(p.destinos.instagram.intento), true);
  assert.equal(esAgenda({ fase: "enviando" }), false);
  assert.equal(esAgenda(null), false);
});

test("(agenda) quitar de la cola un agendado guarda la agenda en agendasRetiradas (también tras descartar) para que PUBLICAR la cancele", () => {
  const libre = quitarDeColaDestinos(agendado(), iso);
  assert.equal(libre.estado, "borrador");
  assert.equal(libre.destinos, undefined);
  assert.equal(libre.agendasRetiradas.length, 1);
  assert.equal(libre.agendasRetiradas[0].contenedorId, "ps-1");
  assert.equal(libre.agendasRetiradas[0].agendaId, "8307575");
  assert.equal(libre.agendasRetiradas[0].hora, HORA);
  assert.equal(libre.agendasRetiradas[0].retirada, iso);
  assert.deepEqual(agendasPendientes(libre).length, 1);
  const tirado = descartar(libre, iso);
  assert.equal(tirado.agendasRetiradas.length, 1, "descartar no la pierde");
  assert.doesNotThrow(() => validarPost(tirado));
  assert.throws(() => validarPost({ ...tirado, agendasRetiradas: [{ hora: "nunca" }] }), /agendasRetiradas/);
  assert.equal(quitarDeColaDestinos(aprobarDestinos(conImagen(base), "2026-12-11T12:00:00-05:00", { versiones, imagenSha: "sha" }, iso), iso).agendasRetiradas, undefined, "sin agenda no se añade nada");
});

test("(agenda) omitir Instagram agendado lo retira; aprobar de nuevo con Instagram conserva el agendado en el destino (PUBLICAR ve el cambio) y sin Instagram lo retira", () => {
  const om = omitirDestino(agendado(), "instagram", iso);
  assert.equal(om.destinos.instagram.estado, "omitido");
  assert.equal(om.agendasRetiradas[0].contenedorId, "ps-1");
  const otraHora = aprobarDestinos(agendado(), "2026-12-11T14:30:00-05:00", { versiones, imagenSha: "sha" }, iso);
  assert.equal(otraHora.destinos.instagram.intento.fase, "agendado", "el agendado sigue en el destino: PUBLICAR compara hora y huella");
  assert.equal(otraHora.destinos.instagram.intento.hora, HORA);
  assert.equal(otraHora.agendasRetiradas, undefined);
  const sinIg = aprobarDestinos(agendado(), "2026-12-11T14:30:00-05:00", { versiones: { facebook: versiones.facebook }, imagenSha: "sha" }, iso);
  assert.equal(sinIg.destinos.instagram, undefined);
  assert.equal(sinIg.agendasRetiradas[0].contenedorId, "ps-1");
});

test("(agenda) un agendado incierto (sin respuesta al agendar): aprobar de nuevo lo retira; decidir pendiente u omitido antes de su hora lo retira; después de la hora no", () => {
  let p = agendado();
  p = marcarDestinoIncierto(p, "instagram", { motivo: "sin respuesta" }, iso);
  const otra = aprobarDestinos(p, "2026-12-11T14:30:00-05:00", { versiones, imagenSha: "sha" }, iso);
  assert.equal(otra.destinos.instagram.intento ?? null, null);
  assert.equal(otra.agendasRetiradas.length, 1);
  for (const decision of ["pendiente", "omitido"]) {
    const antes = decidirIncierto(p, "instagram", decision, {}, iso);
    assert.equal(antes.agendasRetiradas.length, 1, decision);
    const despues = decidirIncierto(p, "instagram", decision, {}, "2026-12-11T20:00:00.000Z");
    assert.equal(despues.agendasRetiradas, undefined, `${decision} tras la hora: Blotato ya no la publicará`);
  }
  assert.equal(decidirIncierto(p, "instagram", "publicado", { permalink: "https://www.instagram.com/p/x/" }, iso).agendasRetiradas, undefined);
});
