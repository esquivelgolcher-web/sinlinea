import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cargarConfig, validarConfig, validarCuenta, cargarCuenta, cargarConfiguracion } from "../src/lib/config.mjs";
import { leerSecretos, secretosRequeridos, describirCredenciales, viaInstagram, nombreClaveBlotato, VIAS_INSTAGRAM } from "../src/lib/secretos.mjs";
import { configDesdeFormulario, formularioDesdeConfig, estadoConexion } from "../src/lib/cuenta.mjs";
import { cuentasActivas } from "../src/cuentas-activas.mjs";
import { raizConCuentas } from "./ayuda/cuentas.mjs";

const real = cargarConfig("config.json");
// Sin Línea tal como era con la Graph API (las demás cuentas siguen así) y con Blotato.
const graph = (() => { const c = structuredClone(real); delete c.blotato; delete c.instagram.via; return { ...c, automatico: { generar: true, publicar: true } }; })();
const blot = { ...structuredClone(graph), instagram: { ...graph.instagram, via: "blotato" }, blotato: { cuentaId: "76431", claveSecreto: "BLOTATO_API_KEY" } };
const CLAVE = "blt_valor-de-la-clave==";

test("(blotato) cuentas/sinlinea/config.json: Instagram sale por Blotato (cuenta 76431, secreto BLOTATO_API_KEY) y automatico.publicar encendido (10-dic)", () => {
  const c = cargarCuenta(".", "sinlinea");
  assert.equal(c.instagram.via, "blotato");
  assert.deepEqual(c.blotato, { cuentaId: "76431", claveSecreto: "BLOTATO_API_KEY" });
  assert.equal(c.automatico.publicar, true, "encendida el 10-dic tras la prueba real");
  assert.equal(real.blotato.cuentaId, "76431", "la configuración efectiva lleva el bloque blotato");
  assert.equal(viaInstagram(real), "blotato");
  // Las demás cuentas no cambian: siguen por la Graph API.
  for (const cfg of cargarConfiguracion(".").cuentas.filter((x) => x.cuenta !== "sinlinea")) {
    assert.equal(viaInstagram(cfg), "graph", cfg.cuenta);
    assert.equal(cfg.blotato, undefined, cfg.cuenta);
  }
});

test("(blotato) validación: instagram.via ∈ {graph, blotato} (graph por defecto); blotato exige cuentaId no vacío y un nombre de secreto válido; no se combina con el origen Environment", () => {
  assert.deepEqual(VIAS_INSTAGRAM, ["graph", "blotato"]);
  assert.equal(viaInstagram(graph), "graph");
  assert.equal(viaInstagram({}), "graph");
  assert.doesNotThrow(() => validarConfig(structuredClone(blot)));
  assert.doesNotThrow(() => validarConfig({ ...structuredClone(graph), instagram: { ...graph.instagram, via: "graph" } }));
  assert.throws(() => validarConfig({ ...structuredClone(graph), instagram: { ...graph.instagram, via: "meta" } }), /instagram\.via/);
  assert.throws(() => validarConfig({ ...structuredClone(blot), blotato: undefined }), /blotato/);
  assert.throws(() => validarConfig({ ...structuredClone(blot), blotato: { cuentaId: "", claveSecreto: "BLOTATO_API_KEY" } }), /blotato\.cuentaId/);
  assert.throws(() => validarConfig({ ...structuredClone(blot), blotato: { cuentaId: 76431, claveSecreto: "BLOTATO_API_KEY" } }), /blotato\.cuentaId/);
  assert.throws(() => validarConfig({ ...structuredClone(blot), blotato: { cuentaId: "76431", claveSecreto: "blotato key" } }), /blotato\.claveSecreto/);
  assert.throws(() => validarConfig({ ...structuredClone(blot), blotato: { cuentaId: "76431" } }), /blotato\.claveSecreto/);
  assert.throws(() => validarConfig({ ...structuredClone(blot), instagram: { ...blot.instagram, origen: "entorno" } }), /entorno/);
  const cruda = JSON.parse(fs.readFileSync("cuentas/sinlinea/config.json", "utf8"));
  assert.throws(() => validarCuenta({ ...cruda, instagram: { ...cruda.instagram, via: "otra" } }, "sinlinea"), /instagram\.via/);
  assert.throws(() => validarCuenta({ ...cruda, blotato: { cuentaId: " ", claveSecreto: "BLOTATO_API_KEY" } }, "sinlinea"), /blotato\.cuentaId/);
});

test("(blotato) secretos: una cuenta por Blotato pide SOLO la clave de Blotato (no IG_ACCESS_TOKEN ni IG_USER_ID); las cuentas graph no cambian", () => {
  assert.deepEqual(leerSecretos(blot, { BLOTATO_API_KEY: CLAVE }), { clave: CLAVE });
  assert.throws(() => leerSecretos(blot, { IG_ACCESS_TOKEN: "IGAA" + "x".repeat(30), IG_USER_ID: "1" }), (err) => /BLOTATO_API_KEY/.test(err.message) && !/IG_ACCESS_TOKEN|IG_USER_ID/.test(err.message));
  // Nombre declarado distinto: en modo actual se lee ese secreto; en el job por cuenta llega con el nombre fijo.
  const otroNombre = { ...blot, blotato: { ...blot.blotato, claveSecreto: "BLOTATO_KEY_SL" } };
  assert.equal(nombreClaveBlotato(otroNombre), "BLOTATO_KEY_SL");
  assert.equal(nombreClaveBlotato(otroNombre, { porCuenta: true }), "BLOTATO_API_KEY");
  assert.deepEqual(leerSecretos(otroNombre, { BLOTATO_KEY_SL: CLAVE }), { clave: CLAVE });
  assert.deepEqual(leerSecretos(otroNombre, { BLOTATO_API_KEY: CLAVE }, { porCuenta: true }), { clave: CLAVE });
  const req = Object.fromEntries(secretosRequeridos(blot).map((r) => [r.nombre, r]));
  assert.equal(req.BLOTATO_API_KEY.obligatorio, true);
  assert.match(req.BLOTATO_API_KEY.uso, /Blotato/);
  for (const n of ["IG_ACCESS_TOKEN", "IG_USER_ID", "GH_PAT"]) assert.equal(req[n], undefined, `${n} no hace falta para publicar por Blotato`);
  const apagada = Object.fromEntries(secretosRequeridos({ ...blot, automatico: { generar: true, publicar: false } }).map((r) => [r.nombre, r]));
  assert.equal(apagada.BLOTATO_API_KEY.obligatorio, false);
  assert.match(describirCredenciales(blot), /Blotato/);
  assert.match(describirCredenciales(blot), /BLOTATO_API_KEY/);
  assert.match(describirCredenciales(blot), /76431/);
  assert.equal(/IG_ACCESS_TOKEN/.test(describirCredenciales(blot)), false);
  // graph: exactamente como antes.
  assert.deepEqual(leerSecretos(graph, { IG_ACCESS_TOKEN: "t", IG_USER_ID: "1" }), { token: "t", usuarioId: "1" });
  assert.ok(secretosRequeridos(graph).some((r) => r.nombre === "IG_ACCESS_TOKEN"));
  assert.match(describirCredenciales(graph), /modo actual: secretos del repositorio IG_ACCESS_TOKEN \/ IG_USER_ID/);
});

test("(blotato) panel: guardar la cuenta desde el formulario conserva instagram.via y el bloque blotato", () => {
  const cruda = JSON.parse(fs.readFileSync("cuentas/sinlinea/config.json", "utf8"));
  const guardada = configDesdeFormulario(formularioDesdeConfig("sinlinea", cruda, ""), cruda);
  assert.equal(guardada.instagram.via, "blotato");
  assert.deepEqual(guardada.blotato, { cuentaId: "76431", claveSecreto: "BLOTATO_API_KEY" });
  assert.doesNotThrow(() => validarCuenta(guardada, "sinlinea"));
  const sinVia = { ...cruda, instagram: { tokenSecreto: "IG_ACCESS_TOKEN", usuarioIdSecreto: "IG_USER_ID" } };
  delete sinVia.blotato;
  const g = configDesdeFormulario(formularioDesdeConfig("sinlinea", sinVia, ""), sinVia);
  assert.equal("via" in g.instagram, false, "una cuenta graph no gana la clave");
  assert.equal("blotato" in g, false);
});

test("(blotato) cuentas-activas: la cuenta por Blotato va en la matriz de modo actual con via y el nombre de su secreto; las graph no cambian de forma", () => {
  const raiz = raizConCuentas({ cuentas: ["sinlinea", "luiseskivelgolcher"], prefijo: "blt-act-" });
  const ruta = path.join(raiz, "cuentas/sinlinea/config.json");
  const c = JSON.parse(fs.readFileSync(ruta, "utf8"));
  fs.writeFileSync(ruta, JSON.stringify({ ...c, instagram: { ...c.instagram, via: "blotato" }, blotato: { cuentaId: "76431", claveSecreto: "BLOTATO_API_KEY" } }, null, 2));
  const { repositorio } = cuentasActivas(cargarConfiguracion(raiz));
  const sl = repositorio.find((x) => x.cuenta === "sinlinea");
  assert.equal(sl.via, "blotato");
  assert.equal(sl.claveSecreto, "BLOTATO_API_KEY");
  const luis = repositorio.find((x) => x.cuenta === "luiseskivelgolcher");
  assert.deepEqual(Object.keys(luis).sort(), ["cuenta", "tokenSecreto", "usuarioIdSecreto"]);
});

test("(blotato) panel: una verificación por Blotato (conexion.json sin nombres de secretos de Meta) vale para la cuenta por Blotato; deja de valer si cambia el secreto de Blotato o la vía", () => {
  const ahora = new Date("2026-12-10T12:00:00Z");
  const cx = (secretos) => ({ estado: "verificada", usuario: "sinlinea.pa", comprobado: "2026-12-10T10:00:00Z", detalle: null, secretos });
  const deBlotato = cx({ via: "blotato", claveSecreto: "BLOTATO_API_KEY", origen: "repositorio" });
  assert.equal(estadoConexion({ conexion: deBlotato, config: blot, id: "sinlinea", ahora }).clave, "verificada");
  const otraClave = { ...blot, blotato: { ...blot.blotato, claveSecreto: "BLOTATO_API_KEY_2" } };
  assert.match(estadoConexion({ conexion: deBlotato, config: otraClave, id: "sinlinea", ahora }).texto, /secretos cambiaron/);
  // Verificación de la época de la Graph API para una cuenta que ahora va por Blotato, y al revés: ya no vale.
  const deGraph = cx({ tokenSecreto: "IG_ACCESS_TOKEN", usuarioIdSecreto: "IG_USER_ID", origen: "repositorio" });
  assert.equal(estadoConexion({ conexion: deGraph, config: blot, id: "sinlinea", ahora }).clave, "pendiente");
  assert.equal(estadoConexion({ conexion: deBlotato, config: graph, id: "sinlinea", ahora }).clave, "pendiente");
  assert.equal(estadoConexion({ conexion: deGraph, config: graph, id: "sinlinea", ahora }).clave, "verificada");
});

test("(agenda) M2: con agendasArchivadas (lo usa el publicador) las cuentas archivadas por Blotato entran en la matriz para vigilar sus agendados; sin la opción, no; las archivadas por Graph nunca", () => {
  const raiz = raizConCuentas({ cuentas: ["sinlinea", "luiseskivelgolcher"], prefijo: "blt-arch-" });
  const archivar = (id, extra) => {
    const ruta = path.join(raiz, `cuentas/${id}/config.json`);
    const c = JSON.parse(fs.readFileSync(ruta, "utf8"));
    fs.writeFileSync(ruta, JSON.stringify({ ...c, archivada: true, automatico: { generar: false, publicar: false }, ...extra(c) }, null, 2));
  };
  archivar("sinlinea", (c) => ({ instagram: { ...c.instagram, via: "blotato" }, blotato: { cuentaId: "76431", claveSecreto: "BLOTATO_API_KEY" } }));
  archivar("luiseskivelgolcher", () => ({}));
  const configuracion = cargarConfiguracion(raiz);
  assert.deepEqual(cuentasActivas(configuracion).repositorio, []);
  const { repositorio } = cuentasActivas(configuracion, { agendasArchivadas: true });
  assert.deepEqual(repositorio.map((x) => x.cuenta), ["sinlinea"]);
  assert.equal(repositorio[0].via, "blotato");
  const yml = fs.readFileSync(".github/workflows/publicar.yml", "utf8");
  assert.match(yml, /node src\/cuentas-activas\.mjs --comprobar-entornos --agendas-archivadas >> "\$GITHUB_OUTPUT"/, "el publicador las pide");
});
