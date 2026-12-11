// Agenda en Blotato y acciones del operador: el agendado vive en el intento del destino Instagram (fase "agendado").
// Una acción del panel que quitaría ese intento (quitar de la cola, omitir, aprobar de nuevo sin Instagram, decidir un
// incierto antes de su hora) lo guarda en post.agendasRetiradas para que PUBLICAR cancele la agenda en Blotato: si no,
// Blotato publicaría algo que el operador retiró.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  FASES_INTENTO, FASES_AGENDA, esAgenda, aprobarDestinos, quitarDeColaDestinos, omitirDestino, decidirIncierto, reservarDestino, avanzarIntento,
  marcarDestinoIncierto, destinosDe, agendasPendientes, agendasSinResolver, aplicarResultadoAgenda, agendaPudoSalir,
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

// C1 (revisión): a 2 min o menos de su hora, o pasada, Blotato pudo publicarla ya. Retirarla entonces (quitar de la cola,
// omitir, aprobar sin Instagram, decidir el incierto) dejaba la pieza libre para volver a enviarla: dos publicaciones.
const a = (min) => new Date(Date.parse(HORA) + min * 60000).toISOString();

test("(agenda) C1: a 2 min o menos de su hora, o pasada, un agendado no se retira: quitar de la cola, omitir y aprobar sin Instagram lanzan «pudo salir ya; espera a que se confirme»", () => {
  for (const cuando of [a(-2), a(-1), a(0), a(1), a(60), a(600)]) {
    assert.equal(agendaPudoSalir(agendado().destinos.instagram.intento, cuando), true, cuando);
    assert.throws(() => quitarDeColaDestinos(agendado(), cuando), /pudo salir ya; espera a que se confirme/, `quitar ${cuando}`);
    assert.throws(() => omitirDestino(agendado(), "instagram", cuando), /pudo salir ya/, `omitir ${cuando}`);
    assert.throws(() => aprobarDestinos(agendado(), "2026-12-11T14:30:00-05:00", { versiones: { facebook: versiones.facebook }, imagenSha: "sha" }, cuando), /pudo salir ya/, `aprobar sin IG ${cuando}`);
  }
  // Con más de 2 min por delante sí (PUBLICAR la cancela).
  assert.equal(agendaPudoSalir(agendado().destinos.instagram.intento, a(-3)), false);
  assert.equal(quitarDeColaDestinos(agendado(), a(-3)).agendasRetiradas.length, 1);
  assert.equal(omitirDestino(agendado(), "instagram", a(-3)).agendasRetiradas.length, 1);
  // Aprobar de nuevo con Instagram conserva el agendado en su destino (no lo retira): se puede siempre.
  const otra = aprobarDestinos(agendado(), "2026-12-11T14:30:00-05:00", { versiones, imagenSha: "sha" }, a(1));
  assert.equal(otra.destinos.instagram.intento.fase, "agendado");
  // Omitir Facebook (sin agenda) no se ve afectado.
  assert.equal(omitirDestino(agendado(), "facebook", a(1)).destinos.facebook.estado, "omitido");
});

test("(agenda) C1: decidir un agendado incierto como pendiente u omitido entre 2 min antes de su hora y 2 h después lanza; publicado siempre se puede", () => {
  const p = marcarDestinoIncierto(agendado(), "instagram", { motivo: "sin respuesta" }, iso);
  for (const cuando of [a(-1), a(5), a(119)]) {
    for (const decision of ["pendiente", "omitido"]) assert.throws(() => decidirIncierto(p, "instagram", decision, {}, cuando), /pudo salir ya/, `${decision} ${cuando}`);
    assert.equal(decidirIncierto(p, "instagram", "publicado", { permalink: "https://www.instagram.com/p/x/" }, cuando).destinos.instagram.estado, "publicado");
  }
  assert.equal(decidirIncierto(p, "instagram", "pendiente", {}, a(120)).destinos.instagram.estado, "pendiente", "pasado el plazo de confirmación decide el operador");
  assert.equal(decidirIncierto(p, "instagram", "pendiente", {}, a(-3)).agendasRetiradas.length, 1, "antes de la hora se retira");
});

test("(agenda) C1: agendasPendientes sigue bloqueando con una retirada publicada sin aplicar o incierta sin decidir; decidir el incierto la libera", () => {
  const e = (resultado) => ({ n: 1, fase: "agendado", inicio: iso, contenedorId: "ps-1", hora: HORA, retirada: iso, ...(resultado ? { resultado } : {}) });
  const con = (...lista) => ({ ...agendado(), agendasRetiradas: lista });
  assert.equal(agendasPendientes(con(e())).length, 1, "sin resultado");
  assert.equal(agendasPendientes(con(e({ estado: "publicado", url: "u", fecha: iso }))).length, 1, "publicado sin aplicar");
  assert.equal(agendasPendientes(con(e({ estado: "publicado", url: "u", fecha: iso, aplicado: true }))).length, 0);
  assert.equal(agendasPendientes(con(e({ estado: "incierto", url: null, fecha: iso }))).length, 1, "incierto sin decidir");
  assert.equal(agendasSinResolver(con(e({ estado: "incierto", url: null, fecha: iso }), e())).length, 1, "PUBLICAR solo cancela o comprueba las que no tienen resultado");
  // El operador decide el destino incierto (tras el plazo): la retirada incierta queda decidida y deja de bloquear.
  const p = marcarDestinoIncierto(con(e({ estado: "incierto", url: null, fecha: iso })), "instagram", { motivo: "x" }, iso);
  const decidido = decidirIncierto(p, "instagram", "pendiente", {}, a(180));
  assert.equal(agendasPendientes(decidido).length, 0);
  assert.equal(decidido.agendasRetiradas[0].resultado.decidido.decision, "pendiente");
  assert.doesNotThrow(() => validarPost(decidido));
});

test("(agenda) C1: aplicarResultadoAgenda — la verdad manda: publicado pone Instagram en publicado con su enlace (en borrador, omitido o pendiente); incierto lo deja incierto con el intento retirado", () => {
  const entrada = { ...agendado().destinos.instagram.intento, retirada: iso, resultado: { estado: "publicado", url: "https://www.instagram.com/p/X/", fecha: iso } };
  // Pieza devuelta a borrador (sin destinos).
  const borrador = quitarDeColaDestinos(agendado({ redes: { instagram: versiones.instagram } }), iso);
  const pub = aplicarResultadoAgenda(borrador, entrada, { estado: "publicado", url: "https://www.instagram.com/p/X/" }, a(10));
  assert.equal(pub.estado, "publicado");
  assert.equal(pub.destinos.instagram.publicacion.permalink, "https://www.instagram.com/p/X/");
  assert.equal(pub.destinos.instagram.publicacion.id, "ps-1");
  assert.equal(pub.publicacion.permalink, "https://www.instagram.com/p/X/");
  assert.equal(Date.parse(pub.programado), Date.parse(HORA), "sin hora, toma la de la agenda");
  assert.doesNotThrow(() => validarPost(pub));
  // Omitido por el operador antes de la hora: igual sale publicado. Facebook sigue pendiente → la pieza sigue programada.
  const omitido = omitirDestino(agendado(), "instagram", iso);
  const pub2 = aplicarResultadoAgenda(omitido, entrada, { estado: "publicado", url: "https://www.instagram.com/p/X/" }, a(10));
  assert.equal(pub2.destinos.instagram.estado, "publicado");
  assert.equal(pub2.destinos.instagram.omitido, null);
  assert.equal(pub2.estado, "programado", "Facebook sigue pendiente");
  // Re-aprobado (Instagram pendiente sin intento): publicado; y con solo Instagram, la pieza queda publicada.
  const re = aprobarDestinos(borrador, "2026-12-11T14:30:00-05:00", { versiones: { instagram: versiones.instagram }, imagenSha: "sha" }, iso);
  assert.equal(aplicarResultadoAgenda(re, entrada, { estado: "publicado", url: "u" }, a(10)).estado, "publicado");
  // Incierto: el destino queda incierto con el intento retirado (sin la marca de retirada) y su motivo.
  const inc = aplicarResultadoAgenda(re, entrada, { estado: "incierto", motivo: "sin evidencia" }, a(130));
  assert.equal(inc.destinos.instagram.estado, "incierto");
  assert.equal(inc.destinos.instagram.intento.contenedorId, "ps-1");
  assert.equal(inc.destinos.instagram.intento.retirada, undefined);
  assert.equal(inc.destinos.instagram.intento.incierto.motivo, "sin evidencia");
  assert.doesNotThrow(() => validarPost(inc));
  // Un publicado no se toca.
  const yaPub = aplicarResultadoAgenda(pub, entrada, { estado: "incierto", motivo: "x" }, a(130));
  assert.equal(yaPub, pub);
});

// M-b (re-revisión): con Instagram incierto y más de 2 h pasada su hora ya no hay nada que esperar: el mensaje pide decidir.
test("(agenda) M-b: retirar un agendado incierto más de 2 h después de su hora pide «decide primero el incierto de Instagram»; dentro del plazo, «pudo salir ya»", () => {
  const p = marcarDestinoIncierto(agendado(), "instagram", { motivo: "sin evidencia" }, iso);
  const sinIg = (cuando) => aprobarDestinos(p, "2026-12-11T14:30:00-05:00", { versiones: { facebook: versiones.facebook }, imagenSha: "sha" }, cuando);
  const conIg = (cuando) => aprobarDestinos(p, "2026-12-11T14:30:00-05:00", { versiones, imagenSha: "sha" }, cuando);
  const omitir = (cuando) => omitirDestino(p, "instagram", cuando);
  for (const accion of [sinIg, conIg, omitir]) {
    assert.throws(() => accion(a(121)), (e) => /decide primero el incierto de Instagram/.test(e.message) && !/espera a que se confirme/.test(e.message), accion.name);
    assert.throws(() => accion(a(60)), /pudo salir ya; espera a que se confirme/, accion.name);
  }
  // Un pendiente agendado (no incierto) pasado el plazo sigue diciendo que se espere la confirmación.
  assert.throws(() => quitarDeColaDestinos(agendado(), a(300)), /pudo salir ya; espera a que se confirme/);
});

// M-a (re-revisión): en el panel, decidir un incierto que lanza (p. ej. «pudo salir ya») avisa y no deja la promesa colgada.
test("(agenda) M-a: panel — decidirDestino avisa el error de decidirIncierto y resuelve null (nada que guardar)", async () => {
  const fuente = fs.readFileSync("panel/app.js", "utf8").replace(/\r\n/g, "\n");
  const inicio = fuente.indexOf("function decidirDestino(");
  const fin = fuente.indexOf("\n}\n", inicio) + 3;
  assert.ok(inicio > 0 && fin > inicio);
  const elementos = { "dialogo-incierto": { returnValue: "", showModal() {} }, "di-texto": {}, "di-enlace": { value: "" } };
  const avisos = [];
  const crear = new Function("$", "destinosDe", "NOMBRES_RED", "decidirIncierto", "avisar", "ahoraIso", `${fuente.slice(inicio, fin)}; return decidirDestino;`);
  const decidirDestino = crear((id) => elementos[id], () => ({ instagram: { intento: { incierto: { motivo: "x" } } } }), { instagram: "Instagram" },
    () => { throw new Error("Instagram está agendado en Blotato para las 12:00: pudo salir ya; espera a que se confirme"); },
    (m, ms) => avisos.push([m, ms]), () => iso);
  for (const decision of ["pendiente", "omitido"]) {
    avisos.length = 0;
    const promesa = decidirDestino({}, "instagram");
    const dialogo = elementos["dialogo-incierto"];
    dialogo.returnValue = decision;
    dialogo.onclose();
    assert.equal(await promesa, null, decision);
    assert.deepEqual(avisos, [["Instagram está agendado en Blotato para las 12:00: pudo salir ya; espera a que se confirme", 8000]]);
  }
});
