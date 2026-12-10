// Aprobación automática por cuenta: solo con automatico.aprobar y automatico.publicar encendidos, sin pausa y sin
// archivar; el post se programa en la siguiente franja libre y queda marcado como aprobado por la máquina.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { aprobacionAutomaticaActiva, programarAutomatico } from "../src/lib/autoaprobar.mjs";

const FRANJAS_SL = ["07:00", "09:30", "12:00", "14:30", "17:00", "19:30"];
const config = { cuenta: "sinlinea", zonaHoraria: "America/Panama", franjas: FRANJAS_SL, automatico: { generar: true, publicar: true, aprobar: true } };
const ahora = new Date("2026-12-10T15:00:00.000Z"); // 10:00 en Panamá
const borrador = { ...JSON.parse(fs.readFileSync("tests/fixtures/post-ejemplo.json", "utf8")), estado: "borrador", programado: null };

test("aprobacionAutomaticaActiva: solo con aprobar y publicar, sin pausa ni archivo", () => {
  assert.equal(aprobacionAutomaticaActiva({ automatico: { aprobar: true, publicar: true } }), true);
  assert.equal(aprobacionAutomaticaActiva({ automatico: { aprobar: true, publicar: false } }), false);
  assert.equal(aprobacionAutomaticaActiva({ automatico: { aprobar: true, publicar: true, pausa: true } }), false);
  assert.equal(aprobacionAutomaticaActiva({ automatico: { generar: true, publicar: true } }), false);
  assert.equal(aprobacionAutomaticaActiva({ automatico: { aprobar: "si", publicar: true } }), false);
  assert.equal(aprobacionAutomaticaActiva({ archivada: true, automatico: { aprobar: true, publicar: true } }), false);
  assert.equal(aprobacionAutomaticaActiva({}), false);
});

test("programarAutomatico: programa en la siguiente franja libre (09:30 ya pasó) y anota la aprobación automática", () => {
  const p = programarAutomatico(borrador, { config, ocupadas: [], ahora });
  assert.equal(p.estado, "programado");
  assert.equal(p.programado, "2026-12-10T12:00:00-05:00", "12:00 de Panamá");
  assert.deepEqual(p.aprobacion, { modo: "automatico", fecha: ahora.toISOString() });
  assert.equal(p.error, null);
  const otro = programarAutomatico(borrador, { config, ocupadas: [p.programado], ahora });
  assert.equal(otro.programado, "2026-12-10T14:30:00-05:00", "14:30 de Panamá: la de las 12:00 ya está ocupada");
});

test("programarAutomatico: respeta el margen de 15 minutos", () => {
  const p = programarAutomatico(borrador, { config, ocupadas: [], ahora: new Date("2026-12-10T16:50:00.000Z") }); // 11:50
  assert.equal(p.programado, "2026-12-10T14:30:00-05:00");
});

test("programarAutomatico: sin franja libre lanza (quien llama deja el post en borrador)", () => {
  assert.throws(() => programarAutomatico(borrador, { config: { ...config, franjas: [] }, ocupadas: [], ahora }), /franjas libres/);
});
