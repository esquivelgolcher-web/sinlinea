// Vía Blotato en las herramientas de cuenta: Probar Instagram, métricas, renovación del token, Verificar y workflows.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { ejecutarPruebaInstagram } from "../src/probar-instagram.mjs";
import { metricasCuentas } from "../src/metricas.mjs";
import { renovarCuentas } from "../src/renovar-token.mjs";
import { ejecutarVerificacion } from "../src/verificar.mjs";
import { anotarEntornos } from "../src/cuentas-activas.mjs";
import { cargarConfiguracion } from "../src/lib/config.mjs";
import { crearClienteBlotato } from "../src/lib/blotato.mjs";
import { raizConCuentas } from "./ayuda/cuentas.mjs";

const CLAVE = "blt_clave-secreta-de-prueba==";
const silencio = { info: () => {}, warn: () => {}, error: () => {} };
// Raíz de pruebas con Sin Línea por Blotato (el ayudante deja todas las cuentas en la vía Graph) y otra cuenta graph.
function raizBlotato({ metricas = false } = {}) {
  const raiz = raizConCuentas({ cuentas: ["sinlinea", "luiseskivelgolcher"], prefijo: "blt-herr-" });
  const ruta = path.join(raiz, "cuentas/sinlinea/config.json");
  const c = JSON.parse(fs.readFileSync(ruta, "utf8"));
  fs.writeFileSync(ruta, JSON.stringify({ ...c, instagram: { ...c.instagram, via: "blotato" }, blotato: { cuentaId: "76431", claveSecreto: "BLOTATO_API_KEY" }, ...(metricas ? { metricas: { recoger: true } } : {}) }, null, 2));
  return raiz;
}
function fetchCuentas(respuesta) {
  const llamadas = [];
  const impl = async (url, op = {}) => {
    llamadas.push({ url, headers: op.headers || {} });
    if (respuesta instanceof Error) throw respuesta;
    const status = respuesta.http || 200;
    return { ok: status < 300, status, json: async () => (respuesta.http ? respuesta.json : respuesta) };
  };
  return { impl, llamadas };
}
const blotatoDe = (f) => (config, { clave }) => crearClienteBlotato({ clave, cuentaId: config.blotato.cuentaId, usuarioEsperado: config.marca.usuario, fetchImpl: f.impl, esperar: async () => {}, log: silencio });

test("(blotato) Probar Instagram: comprueba la clave y la cuenta con /users/me/accounts y escribe conexion.json verificada o error (sin token-info: no hay token de Meta)", async () => {
  const raiz = raizBlotato();
  const configuracion = cargarConfiguracion(raiz);
  const ahora = new Date("2026-12-10T12:00:00Z");
  const igDe = () => { throw new Error("no debe usarse la Graph API"); };
  const ok = fetchCuentas({ items: [{ id: "76431", platform: "instagram", username: "sinlinea.pa" }] });
  const r = await ejecutarPruebaInstagram({ configuracion, cuenta: "sinlinea", env: { BLOTATO_API_KEY: CLAVE }, igDe, blotatoDe: blotatoDe(ok), raiz, ahora, porCuenta: true });
  assert.equal(r.ok, true, r.lineas.join("\n"));
  assert.match(r.lineas.join("\n"), /Blotato/);
  assert.match(r.lineas.join("\n"), /76431/);
  assert.equal(ok.llamadas[0].url, "https://backend.blotato.com/v2/users/me/accounts?platform=instagram");
  const cx = JSON.parse(fs.readFileSync(path.join(raiz, "data/sinlinea/conexion.json"), "utf8"));
  assert.equal(cx.estado, "verificada");
  assert.equal(cx.usuario, "sinlinea.pa");
  assert.equal(cx.secretos.via, "blotato");
  assert.equal(cx.secretos.claveSecreto, "BLOTATO_API_KEY");
  assert.equal(fs.existsSync(path.join(raiz, "data/sinlinea/token-info.json")), false);
  // Usuario distinto, cuenta no conectada y clave rechazada: error, sin la clave en ninguna parte.
  for (const [respuesta, patron] of [
    [{ items: [{ id: "76431", platform: "instagram", username: "otra" }] }, /@otra.*se esperaba @sinlinea\.pa/],
    [{ items: [] }, /76431/],
    [{ http: 401, json: { message: `bad ${CLAVE}` } }, /401|clave/],
  ]) {
    const r2 = await ejecutarPruebaInstagram({ configuracion, cuenta: "sinlinea", env: { BLOTATO_API_KEY: CLAVE }, igDe, blotatoDe: blotatoDe(fetchCuentas(respuesta)), raiz, ahora, porCuenta: true });
    assert.equal(r2.ok, false);
    assert.match(r2.lineas.join("\n"), patron);
    const c2 = fs.readFileSync(path.join(raiz, "data/sinlinea/conexion.json"), "utf8");
    assert.equal(JSON.parse(c2).estado, "error");
    assert.equal((c2 + r2.lineas.join("\n")).includes(CLAVE), false);
  }
  // Sin la clave: credenciales pendientes, nombrando BLOTATO_API_KEY (y no los secretos de Meta).
  const sin = await ejecutarPruebaInstagram({ configuracion, cuenta: "sinlinea", env: { IG_ACCESS_TOKEN: "x", IG_USER_ID: "1" }, igDe, blotatoDe: blotatoDe(ok), raiz, ahora, porCuenta: true });
  assert.equal(sin.ok, false);
  assert.match(sin.lineas.join("\n"), /BLOTATO_API_KEY/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(raiz, "data/sinlinea/conexion.json"), "utf8")).estado, "credenciales-pendientes");
});

test("(blotato) métricas: una cuenta por Blotato se salta Instagram con un aviso claro y sin error (la corrida no sale en rojo)", async () => {
  const configuracion = cargarConfiguracion(raizBlotato({ metricas: true }));
  const avisos = [];
  let llamado = false;
  const r = await metricasCuentas({ configuracion, igDe: () => { llamado = true; }, soloCuenta: "sinlinea", porCuenta: true, env: {}, log: { info: () => {}, warn: (m) => avisos.push(m), error: (m) => avisos.push(m) } });
  assert.equal(llamado, false);
  assert.equal(r.resultados.sinlinea.error, undefined);
  assert.equal(r.resultados.sinlinea.motivo, "via-blotato");
  assert.ok(avisos.some((m) => /métricas no disponibles por Blotato/.test(m)));
});

test("(blotato) renovar-token: no hay token de Meta que renovar para una cuenta por Blotato (sin error ni aviso de vencimiento)", async () => {
  const raiz = raizBlotato();
  const configuracion = cargarConfiguracion(raiz);
  let llamado = false;
  const r = await renovarCuentas({ configuracion, raiz, env: {}, igDe: () => { llamado = true; }, log: silencio, soloCuenta: "sinlinea", porCuenta: true });
  assert.equal(llamado, false);
  assert.equal(r.resultados.sinlinea.error, undefined);
  assert.equal(r.resultados.sinlinea.motivo, "via-blotato");
  assert.equal(fs.existsSync(path.join(raiz, "temp/nuevo-token-IG_ACCESS_TOKEN.txt")), false);
});

test("(blotato) Verificar: la cuenta por Blotato exige BLOTATO_API_KEY (no IG_*) y no vigila el token de Meta", () => {
  const raiz = raizBlotato();
  fs.mkdirSync(path.join(raiz, "templates"), { recursive: true });
  fs.copyFileSync("templates/post.html", path.join(raiz, "templates/post.html"));
  fs.mkdirSync(path.join(raiz, "assets/fonts"), { recursive: true });
  for (const f of ["Anton-Regular.ttf", "Inter-Variable.ttf"]) fs.writeFileSync(path.join(raiz, "assets/fonts", f), "");
  const r = ejecutarVerificacion({ raiz, env: { BLOTATO_API_KEY: CLAVE }, ahora: new Date("2026-12-10T12:00:00Z"), soloCuenta: "sinlinea", porCuenta: true });
  const texto = r.lineas.join("\n");
  assert.equal(r.ok, true, texto);
  assert.match(texto, /BLOTATO_API_KEY.*OK/);
  assert.equal(/IG_ACCESS_TOKEN|IG_USER_ID/.test(texto), false, texto);
  assert.equal(/token-info|token de Instagram/.test(texto), false, "sin avisos de token de Meta");
  assert.equal(texto.includes(CLAVE), false);
  const sin = ejecutarVerificacion({ raiz, env: {}, ahora: new Date("2026-12-10T12:00:00Z"), soloCuenta: "sinlinea", porCuenta: true });
  assert.equal(sin.ok, false);
  assert.deepEqual(sin.faltantes, ["BLOTATO_API_KEY"]);
});

const wf = (n) => parse(fs.readFileSync(`.github/workflows/${n}.yml`, "utf8"));
const EXPOSICION = "${{ matrix.via == 'blotato' && secrets[matrix.claveSecreto] || '' }}";

test("(blotato) workflows: publicar.yml expone BLOTATO_API_KEY (el secreto declarado) en el paso que publica, solo en los jobs de cuentas por Blotato; Probar Instagram y Verificar también", () => {
  const p = wf("publicar");
  const paso = p.jobs["publicar-repositorio"].steps.find((s) => /node src\/publicar\.mjs/.test(s.run || ""));
  assert.equal(paso.env.BLOTATO_API_KEY, EXPOSICION);
  assert.equal(p.jobs["publicar-repositorio"].env.BLOTATO_API_KEY, undefined, "solo en el paso que publica");
  const pr = wf("probar-instagram");
  assert.equal(pr.jobs["probar-repositorio"].steps.find((s) => /probar-instagram\.mjs/.test(s.run || "")).env.BLOTATO_API_KEY, EXPOSICION);
  const v = wf("verificar");
  assert.equal(v.jobs["verificar-repositorio"].steps.find((s) => /verificar\.mjs --cuenta/.test(s.run || "")).env.BLOTATO_API_KEY, EXPOSICION);
  for (const n of ["metricas", "renovar-token"]) assert.equal(fs.readFileSync(`.github/workflows/${n}.yml`, "utf8").includes("BLOTATO"), false, `${n} no necesita la clave de Blotato`);
});

test("(GH_PAT) PUBLICAR no depende de GH_PAT: si la comprobación de metadatos del Environment no se pudo hacer, el job de la cuenta avisa y publica; si se hizo y faltan secretos, falla como antes", async () => {
  const anotada = await anotarEntornos([{ cuenta: "x", entorno: "cuenta-x", nombres: ["IG_ACCESS_TOKEN", "IG_USER_ID"] }], { comprobar: async () => ({ ok: false, permiso: false, motivo: "falta GH_PAT" }) });
  assert.equal(anotada[0].completo, "false");
  assert.equal(anotada[0].comprobado, "false");
  const sinPermisoNulo = await anotarEntornos([{ cuenta: "x", entorno: "cuenta-x", nombres: [] }], { comprobar: async () => ({ ok: false, permiso: null, motivo: "API caída" }) });
  assert.equal(sinPermisoNulo[0].comprobado, "false");
  const confirmado = await anotarEntornos([{ cuenta: "x", entorno: "cuenta-x", nombres: [] }], { comprobar: async () => ({ ok: false, permiso: true, motivo: "falta IG_USER_ID" }) });
  assert.equal(confirmado[0].comprobado, "true");
  const guardia = wf("publicar").jobs["publicar-entorno"].steps.find((s) => /Environment de la cuenta está completo/.test(s.name || ""));
  assert.equal(guardia.env.COMPROBADO, "${{ matrix.comprobado }}");
  assert.match(guardia.run, /::warning::/);
  assert.match(guardia.run, /if \[ "\$COMPROBADO" = "true" \]/);
  assert.match(guardia.run, /exit 1/);
});
