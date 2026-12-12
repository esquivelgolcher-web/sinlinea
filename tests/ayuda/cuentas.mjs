// Ayudante de pruebas: arma una raíz temporal con la configuración global y las cuentas.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const CUENTA_PRINCIPAL = "sinlinea";

function copiarDir(origen, destino, { omitir = [] } = {}) {
  fs.mkdirSync(destino, { recursive: true });
  for (const e of fs.readdirSync(origen, { withFileTypes: true })) {
    if (omitir.includes(e.name)) continue;
    const o = path.join(origen, e.name);
    const d = path.join(destino, e.name);
    if (e.isDirectory()) copiarDir(o, d);
    else fs.copyFileSync(o, d);
  }
}

// Crea <raiz> con config.json y cuentas/. `cuentas` es la lista de ids a activar:
// "sinlinea" se copia del repo; cualquier otro id se copia de tests/fixtures/cuentas/<id>.
// `global` permite sobreescribir claves del config.json global (p. ej. pages.baseUrl).
export function raizConCuentas({ cuentas = [CUENTA_PRINCIPAL], global = {}, prefijo = "sl-" } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
  const g = { ...JSON.parse(fs.readFileSync("config.json", "utf8")), ...global, cuentas };
  fs.writeFileSync(path.join(raiz, "config.json"), JSON.stringify(g, null, 2) + "\n");
  for (const id of cuentas) {
    const origen = fs.existsSync(path.join("cuentas", id)) ? path.join("cuentas", id) : path.join("tests", "fixtures", "cuentas", id);
    copiarDir(origen, path.join(raiz, "cuentas", id), { omitir: ["logo.png"] });
    if (id === CUENTA_PRINCIPAL) {
      // Las pruebas ejercitan los flujos completos: la cuenta principal va siempre con la automatización
      // encendida, aunque en producción esté pausada temporalmente.
      const rutaCfg = path.join(raiz, "cuentas", id, "config.json");
      const cfg = JSON.parse(fs.readFileSync(rutaCfg, "utf8"));
      cfg.automatico = { generar: true, publicar: true };
      // Y con el comportamiento clásico de las demás cuentas (fotos y gráficos de IA, glosa de la garza, aprobación manual):
      // la plantilla «escrita» de Sin Línea tiene sus propias pruebas con la configuración real.
      cfg.marca = { ...cfg.marca, plantillas: ["foto", "dato", "titular"] };
      // Las fixtures traen notas de hasta ~2 días: antigüedad máxima clásica (la real de Sin Línea es 12 h).
      cfg.generar = { ...cfg.generar, maxBorradoresPorDia: 12, maxHorasAntiguedad: 48 };
      // Y con la ventana de generación clásica (3,5 h) y 2 piezas por corrida: la real de Sin Línea (12 h, 6 piezas, porque
      // Blotato agenda cada pieza a su hora) tiene su propia prueba.
      cfg.generar.maxPorCorrida = 2;
      delete cfg.generar.ventanaHoras;
      delete cfg.ilustraciones.activo;
      if (cfg.glosas) { delete cfg.glosas.diseno; delete cfg.glosas.franjas; cfg.glosas = { ...cfg.glosas, activo: false, porDia: 1, personaje: { nombre: "La Garza María", cargo: "Comentarista del Palacio" } }; }
      fs.writeFileSync(rutaCfg, JSON.stringify(cfg, null, 2) + "\n");
    }
    // Las cuentas reales pueden migrar a modo Environment; las pruebas ejercitan el modo repositorio (nombres declarados)
    // salvo que una prueba fije otro origen explícitamente.
    const rutaIg = path.join(raiz, "cuentas", id, "config.json");
    const cfgIg = JSON.parse(fs.readFileSync(rutaIg, "utf8"));
    let cambiada = false;
    if (cfgIg.instagram?.origen === "entorno") { delete cfgIg.instagram.origen; cambiada = true; }
    // Igual con la vía de publicación: las pruebas ejercitan la Graph API salvo que una prueba fije Blotato.
    if (cfgIg.instagram?.via !== undefined || cfgIg.blotato !== undefined) { delete cfgIg.instagram?.via; delete cfgIg.blotato; cambiada = true; }
    // Las cuentas reales secundarias pueden estar encendidas en producción; las pruebas que las copian asumen la
    // automatización apagada (la principal es la que ejercita los flujos completos). Una prueba puede encenderla después.
    if (id !== CUENTA_PRINCIPAL && fs.existsSync(path.join("cuentas", id))) {
      cfgIg.automatico = { generar: false, publicar: false };
      // Una cuenta real archivada se ejercita como cuenta secundaria normal (las pruebas de archivo usan sus fixtures).
      if (cfgIg.archivada !== undefined || cfgIg.archivadaEn !== undefined) { delete cfgIg.archivada; delete cfgIg.archivadaEn; }
      // Lo mismo con las conexiones multicanal (Facebook, Threads): se conservan sus identificadores, apagadas.
      for (const red of Object.keys(cfgIg.conexiones || {})) cfgIg.conexiones[red] = { ...cfgIg.conexiones[red], publicar: false };
      cambiada = true;
    }
    if (cambiada) fs.writeFileSync(rutaIg, JSON.stringify(cfgIg, null, 2) + "\n");
    if (fs.existsSync(path.join(origen, "logo.png"))) fs.writeFileSync(path.join(raiz, "cuentas", id, "logo.png"), Buffer.from([0x89])); // marcador: solo se comprueba que exista
    fs.mkdirSync(path.join(raiz, "data", id), { recursive: true });
  }
  for (const d of ["posts", "public/img", "public/ilus", "temp"]) fs.mkdirSync(path.join(raiz, d), { recursive: true });
  return raiz;
}
