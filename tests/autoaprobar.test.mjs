// Aprobación automática por cuenta: solo con automatico.aprobar y automatico.publicar encendidos, sin pausa y sin
// archivar; el post se programa en la siguiente franja libre y queda marcado como aprobado por la máquina.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { aprobacionAutomaticaActiva, programarAutomatico, franjasLibresProximas, VENTANA_GENERACION_HORAS, franjasReservadasGlosa, ventanaGeneracionHoras } from "../src/lib/autoaprobar.mjs";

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

// Solo programarAutomatico pone `aprobacion`; toda acción manual sobre la cola la quita (el post deja de ser automático).
test("quitar de la cola o volver a aprobar a mano borra la marca de aprobación automática", async () => {
  const { quitarDeCola } = await import("../src/lib/estados.mjs");
  const { aprobarDestinos, quitarDeColaDestinos } = await import("../src/lib/destinos.mjs");
  const conImagen = { ...borrador, imagen: { ruta: `public/img/${borrador.id}.jpg`, url: "https://x/img.jpg", hash: "0".repeat(16), version: 1, renderizada: ahora.toISOString() } };
  const auto = programarAutomatico(conImagen, { config, ocupadas: [], ahora });
  assert.equal(auto.aprobacion.modo, "automatico");
  assert.equal("destinos" in auto, false, "el automático no escribe destinos: sale por la ruta heredada de Instagram");
  const iso = "2026-12-10T15:05:00.000Z";
  const fuera = quitarDeCola(auto, iso);
  assert.equal(fuera.estado, "borrador");
  assert.equal("aprobacion" in fuera, false);
  const fueraD = quitarDeColaDestinos(auto, iso);
  assert.equal(fueraD.estado, "borrador");
  assert.equal("aprobacion" in fueraD, false);
  const otraHora = aprobarDestinos(auto, "2026-12-10T17:00:00-05:00", { versiones: { instagram: auto.caption }, imagenSha: "sha" }, iso);
  assert.equal(otraHora.estado, "programado");
  assert.equal(otraHora.programado, "2026-12-10T17:00:00-05:00");
  assert.equal("aprobacion" in otraHora, false, "cambiar la hora a mano la convierte en aprobación manual");
  const conDestinos = aprobarDestinos(fuera, "2026-12-10T17:00:00-05:00", { versiones: { instagram: auto.caption }, imagenSha: "sha" }, iso);
  const parcial = { ...conDestinos, aprobacion: { modo: "automatico", fecha: iso }, destinos: { ...conDestinos.destinos, threads: { ...conDestinos.destinos.instagram, estado: "publicado" } } };
  assert.equal("aprobacion" in quitarDeColaDestinos(parcial, iso), false, "también cuando queda una entrega publicada");
});

test("programable: solo un borrador con imagen y sin revisión pendiente", async () => {
  const { programable } = await import("../src/lib/autoaprobar.mjs");
  const img = { imagen: { hash: "0".repeat(16) } };
  assert.equal(programable({ ...borrador, ...img }), true);
  assert.equal(programable({ ...borrador, imagen: null }), false);
  assert.equal(programable({ ...borrador, ...img, estado: "error" }), false);
  assert.equal(programable({ ...borrador, ...img, revision: { estado: "pendiente", notas: ["Carrusel sin renderizar"] } }), false);
});

test("vencidoAutomatico: solo el automático programado con más de 3 h de retraso", async () => {
  const { vencidoAutomatico, HORAS_FRENO_AUTOMATICO } = await import("../src/lib/autoaprobar.mjs");
  assert.equal(HORAS_FRENO_AUTOMATICO, 3);
  const hace = (min) => new Date(ahora.getTime() - min * 60000).toISOString();
  const auto = (min) => ({ ...borrador, estado: "programado", programado: hace(min), aprobacion: { modo: "automatico", fecha: hace(min + 60) } });
  assert.equal(vencidoAutomatico(auto(179), ahora), false);
  assert.equal(vencidoAutomatico(auto(180), ahora), false); // justo 3 h: no es "más de"
  assert.equal(vencidoAutomatico(auto(181), ahora), true);
  assert.equal(vencidoAutomatico({ ...auto(48 * 60), aprobacion: undefined }, ahora), false); // a mano
  assert.equal(vencidoAutomatico({ ...auto(600), estado: "error" }, ahora), false);
});

test("vencerAutomatico: solo desde programado; descarta con motivo y fecha", async () => {
  const { vencerAutomatico } = await import("../src/lib/estados.mjs");
  const p = { ...borrador, estado: "programado", programado: "2026-12-10T10:00:00.000Z" };
  const v = vencerAutomatico(p, "2026-12-10T15:00:00.000Z");
  assert.equal(v.estado, "descartado");
  assert.equal(v.programado, null);
  assert.deepEqual(v.descarte, { motivo: "vencido-automatico", fecha: "2026-12-10T15:00:00.000Z" });
  assert.throws(() => vencerAutomatico(borrador, "2026-12-10T15:00:00.000Z"));
});

test("vencidoAutomatico: no descarta un post con destinos ya tocados", async () => {
  const { vencidoAutomatico } = await import("../src/lib/autoaprobar.mjs");
  const tarde = new Date(ahora.getTime() - 5 * 3600000).toISOString();
  const auto = { ...borrador, estado: "programado", programado: tarde, aprobacion: { modo: "automatico", fecha: tarde } };
  const pend = { estado: "pendiente", intento: null };
  assert.equal(vencidoAutomatico(auto, ahora), true);
  assert.equal(vencidoAutomatico({ ...auto, destinos: { instagram: pend, facebook: pend } }, ahora), true);
  assert.equal(vencidoAutomatico({ ...auto, destinos: { instagram: { estado: "publicado" }, facebook: pend } }, ahora), false);
  assert.equal(vencidoAutomatico({ ...auto, destinos: { instagram: { estado: "incierto", intento: { fase: "enviando" } } } }, ahora), false);
  assert.equal(vencidoAutomatico({ ...auto, destinos: { instagram: { estado: "pendiente", intento: { fase: "reservado" } } } }, ahora), false);
});

// Ventana de generación: con la aprobación automática, cada corrida crea como mucho una pieza por franja libre que
// empiece dentro de las próximas 3,5 horas (con el mismo margen de 15 minutos con que se programa). Con la corrida a las
// :20 cada 3 horas, la de las 16:20 ve las de 17:00 y 19:30.
const panama = (hhmm, dia = "2026-12-10") => new Date(`${dia}T${hhmm}:00-05:00`);
test("franjasLibresProximas: solo las franjas libres de las próximas 3,5 horas", () => {
  assert.equal(VENTANA_GENERACION_HORAS, 3.5);
  assert.deepEqual(franjasLibresProximas({ config, ocupadas: [], ahora: panama("04:20") }), ["2026-12-10T07:00:00-05:00"]);
  assert.deepEqual(franjasLibresProximas({ config, ocupadas: [], ahora: panama("22:20") }), []);
  assert.deepEqual(franjasLibresProximas({ config, ocupadas: [], ahora: panama("16:20") }), ["2026-12-10T17:00:00-05:00", "2026-12-10T19:30:00-05:00"], "19:30 queda a 3 h 10 min");
  assert.deepEqual(franjasLibresProximas({ config, ocupadas: [], ahora: panama("13:20") }), ["2026-12-10T14:30:00-05:00"], "17:00 queda a 3 h 40 min");
  assert.deepEqual(franjasLibresProximas({ config, ocupadas: [], ahora: panama("06:40") }), ["2026-12-10T07:00:00-05:00", "2026-12-10T09:30:00-05:00"]);
  assert.deepEqual(franjasLibresProximas({ config, ocupadas: [], ahora: panama("19:20") }), [], "19:30 cae dentro del margen de 15 minutos");
  assert.deepEqual(franjasLibresProximas({ config, ocupadas: ["2026-12-10T12:00:00.000Z"], ahora: panama("04:20") }), [], "la de 07:00 ya está programada");
  assert.deepEqual(franjasLibresProximas({ config: { ...config, franjas: [] }, ocupadas: [], ahora: panama("04:20") }), []);
  assert.deepEqual(franjasLibresProximas({ config, ocupadas: [], ahora: panama("13:20"), horas: 3 }), ["2026-12-10T14:30:00-05:00"]);
});

// generar.ventanaHoras (por cuenta) reemplaza a VENTANA_GENERACION_HORAS: Sin Línea usa 12 h porque GitHub corre Generar
// pocas veces al día y Blotato publica cada pieza a su hora.
test("ventanaGeneracionHoras y franjasLibresProximas: generar.ventanaHoras de la cuenta reemplaza a los 3,5 h", () => {
  assert.equal(ventanaGeneracionHoras(config), VENTANA_GENERACION_HORAS);
  const doce = { ...config, generar: { ventanaHoras: 12 } };
  assert.equal(ventanaGeneracionHoras(doce), 12);
  assert.deepEqual(franjasLibresProximas({ config: doce, ocupadas: [], ahora: panama("04:20") }),
    ["07:00", "09:30", "12:00", "14:30"].map((h) => `2026-12-10T${h}:00-05:00`), "hasta las 16:20");
  assert.deepEqual(franjasLibresProximas({ config: doce, ocupadas: [], ahora: panama("04:20"), horas: 3.5 }), ["2026-12-10T07:00:00-05:00"], "horas explícitas mandan");
});

// Franjas de la glosa (glosas.franjas): con la aprobación automática y las glosas activas, esas horas son solo de la
// glosa; las noticias (y todo lo que no es glosa) usan las demás.
const reservada = { ...config, glosas: { activo: true, porDia: 2, franjas: ["12:00", "19:30"] } };
test("franjasReservadasGlosa: solo con aprobación automática, glosas activas y glosas.franjas", () => {
  assert.deepEqual(franjasReservadasGlosa(reservada), ["12:00", "19:30"]);
  assert.equal(franjasReservadasGlosa({ ...reservada, glosas: { ...reservada.glosas, activo: false } }), null);
  assert.equal(franjasReservadasGlosa({ ...reservada, automatico: { generar: true, publicar: false, aprobar: true } }), null);
  assert.equal(franjasReservadasGlosa({ ...reservada, glosas: { activo: true } }), null);
  assert.equal(franjasReservadasGlosa(config), null);
});

test("franjasLibresProximas con glosas.franjas: las noticias no ven las reservadas y la glosa solo ve esas", () => {
  const ver = (hhmm, tipo) => franjasLibresProximas({ config: reservada, ocupadas: [], ahora: panama(hhmm), tipo });
  assert.deepEqual(ver("04:20"), ["2026-12-10T07:00:00-05:00"]);
  assert.deepEqual(ver("04:20", "glosa"), []);
  assert.deepEqual(ver("10:20"), [], "la de 12:00 es de la glosa y la de 14:30 queda fuera");
  assert.deepEqual(ver("10:20", "glosa"), ["2026-12-10T12:00:00-05:00"]);
  assert.deepEqual(ver("13:20"), ["2026-12-10T14:30:00-05:00"]);
  assert.deepEqual(ver("16:20"), ["2026-12-10T17:00:00-05:00"]);
  assert.deepEqual(ver("16:20", "glosa"), ["2026-12-10T19:30:00-05:00"]);
  assert.deepEqual(ver("19:20"), []);
  assert.deepEqual(ver("19:20", "glosa"), []);
});

test("programarAutomatico con glosas.franjas: la noticia salta la franja de la glosa y la glosa va a la suya", () => {
  const noticia = programarAutomatico(borrador, { config: reservada, ocupadas: [], ahora: panama("10:20") });
  assert.equal(noticia.programado, "2026-12-10T14:30:00-05:00", "12:00 está reservada para la glosa");
  const glosa = programarAutomatico({ ...borrador, formato: "glosa" }, { config: reservada, ocupadas: [], ahora: panama("10:20") });
  assert.equal(glosa.programado, "2026-12-10T12:00:00-05:00");
  const despues = programarAutomatico({ ...borrador, formato: "glosa" }, { config: reservada, ocupadas: [glosa.programado], ahora: panama("10:20") });
  assert.equal(despues.programado, "2026-12-10T19:30:00-05:00", "solo las franjas de la glosa");
  const sinReserva = programarAutomatico(borrador, { config, ocupadas: [], ahora: panama("10:20") });
  assert.equal(sinReserva.programado, "2026-12-10T12:00:00-05:00", "sin glosas.franjas, como siempre");
});
