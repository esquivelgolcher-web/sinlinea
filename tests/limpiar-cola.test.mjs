import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { limpiarCola } from "../src/limpiar-cola.mjs";
import { leerPosts, escribirPost } from "../src/lib/posts.mjs";

const AHORA = new Date("2026-12-10T15:00:00.000Z");
const log = { info() {}, warn() {} };

function post(id, estado, cuenta, extra = {}) {
  return {
    id, estado, cuenta,
    fuente: { medio: "La Prensa", url: "https://p.test/" + id, titulo: "T", publicado: "2026-09-07T13:10:00.000Z" },
    categoria: "SOCIEDAD", titular: "Titular", bajada: "Bajada", caption: "Cap", hashtags: ["#Panamá"],
    variante: "negro", imagen: null, programado: estado === "programado" ? "2026-10-01T12:00:00.000Z" : null,
    publicacion: null, error: null, creado: "2026-09-07T19:20:31.000Z", actualizado: "2026-09-07T19:20:31.000Z", ...extra,
  };
}

function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "limpiar-"));
  const posts = [
    post("2026-09-07-1000-sinlinea-a-0001", "borrador", "sinlinea"),
    post("2026-09-07-1001-sinlinea-a-0002", "borrador", "sinlinea"),
    post("2026-09-07-1002-sinlinea-a-0003", "programado", "sinlinea", { aprobacion: { modo: "automatico", fecha: "2026-09-07T20:00:00.000Z" } }),
    post("2026-09-07-1003-sinlinea-a-0004", "programado", "sinlinea"),
    post("2026-09-07-1004-leopopexiv-a-0005", "borrador", "leopopexiv"),
    post("2026-09-07-1005-sinlinea-a-0006", "publicado", "sinlinea", { publicacion: { idMedia: "1", permalink: "https://i.test/1", fecha: "2026-09-07T20:00:00.000Z" } }),
  ];
  for (const p of posts) escribirPost(dir, p);
  return dir;
}
const contenidos = (dir) => Object.fromEntries(fs.readdirSync(dir).map((f) => [f, fs.readFileSync(path.join(dir, f), "utf8")]));

test("con aplicar descarta borradores y programados de la cuenta y nada más", async () => {
  const dir = montar();
  const antes = contenidos(dir);
  const r = await limpiarCola({ dir, cuenta: "sinlinea", ahora: AHORA, aplicar: true, log });
  assert.equal(r.descartados.length, 4);
  const por = Object.fromEntries(leerPosts(dir, { log }).map((p) => [p.id, p]));
  for (const id of r.descartados) {
    assert.equal(por[id].estado, "descartado");
    assert.equal(por[id].descarte.motivo, "limpieza-2026-12-10");
    assert.equal(por[id].descarte.fecha, AHORA.toISOString());
    assert.equal(por[id].programado, null);
    assert.equal(por[id].aprobacion, undefined);
  }
  const despues = contenidos(dir);
  assert.deepEqual(Object.keys(despues).sort(), Object.keys(antes).sort(), "sin archivos nuevos ni borrados");
  assert.equal(despues["2026-09-07-1004-leopopexiv-a-0005.json"], antes["2026-09-07-1004-leopopexiv-a-0005.json"]);
  assert.equal(despues["2026-09-07-1005-sinlinea-a-0006.json"], antes["2026-09-07-1005-sinlinea-a-0006.json"]);
});

test("sin aplicar solo lista: ningún archivo cambia", async () => {
  const dir = montar();
  const antes = contenidos(dir);
  const r = await limpiarCola({ dir, cuenta: "sinlinea", ahora: AHORA, log });
  assert.equal(r.descartados.length, 4);
  assert.deepEqual(contenidos(dir), antes);
});
