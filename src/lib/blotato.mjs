// Cliente de Blotato (API REST v2) para publicar en Instagram sin token de Meta: una cuenta con instagram.via = "blotato"
// publica por la cuenta de Instagram que el operador conectó en Blotato (blotato.cuentaId), con UNA sola llave (el
// secreto blotato.claveSecreto, p. ej. BLOTATO_API_KEY). Hechos de la API (documentación oficial de Blotato):
//   - Base https://backend.blotato.com/v2, cabecera `blotato-api-key`; 401 = clave mala.
//   - POST /posts { post: { accountId, content: { text, mediaUrls, platform: "instagram" }, target: { targetType:
//     "instagram" } } } → 201 { postSubmissionId } (aceptado, aún no publicado). Sin scheduledTime publica ya; para una
//     imagen de feed no se manda mediaType; varias imágenes = carrusel (máx. 10).
//   - GET /posts/{postSubmissionId} → { status: "in-progress" | "scheduled" | "published" | "failed", publicUrl?,
//     errorMessage? }. "in-progress" también puede salir si no encuentra el registro: no prueba que se publique, pero
//     PUBLICAR no reenvía mientras dure (como mucho 2 h desde el intento si el operador ya decidió reenviar).
//   - POST /media { url } → { url } alojada en Blotato (90009 = no pudo bajarla).
//   - GET /users/me/accounts?platform=instagram → { items: [{ id, platform, username }] }.
//   - Instagram por Blotato rechaza más de 5 hashtags (422, código 30004).
//   - Agenda: el mismo POST /posts con scheduledTime (ISO UTC) en la RAÍZ del cuerpo, hermano de `post` (dentro de `post`
//     se ignora y publica YA) → 201 { postSubmissionId, scheduledTime }. GET /schedules?limit=&cursor= lista las agendas
//     futuras ({ items: [{ id, scheduledAt, account: { id } }], cursor }, en orden ascendente); DELETE /schedules/{id} →
//     204 (404 si no existe o ya no es futura). Nada enlaza agenda y postSubmissionId: se enlazan por cuenta y mismo
//     instante (una cuenta no tiene dos posts en la misma franja). GET /posts?since=&until=&status=&platform= lista lo
//     publicado o fallido ({ items: [{ postTime, text, account: { id }, state: { type, postUrl?, errorMessage? } }] }).
// Diferencia con la Graph API: aquí CREAR la publicación ES enviarla (no hay contenedor previo). Por eso el cliente se
// anuncia con `envioEnUnPaso` y PUBLICAR persiste la fase «enviando» antes de llamar a enviarPublicacion, guarda el
// postSubmissionId como contenedorId en cuanto llega (evidencia) y después espera la confirmación con esperarPublicacion.
import { ErrorIncierto } from "./incierto.mjs";
import { ocultarSecretos } from "./secretos.mjs";

export const HOST_BLOTATO = "https://backend.blotato.com/v2";
export const MAX_HASHTAGS_BLOTATO = 5;
export const MAX_IMAGENES_BLOTATO = 10;
// Espera de la confirmación: 18 consultas × 10 s (3 min). Blotato pide ≥ 10 s entre consultas (límite: 60/min).
export const CONSULTAS_ESTADO = 18;
export const ESPERA_ESTADO_MS = 10000;
// Tiempo máximo de cada llamada a Blotato (y del HEAD de la imagen): una respuesta que no llega no cuelga la corrida.
export const TIEMPO_MAXIMO_MS = 30000;
// Listados (GET /schedules, GET /posts): páginas de 50, como mucho 5 por búsqueda (límite de /schedules no publicado).
export const LIMITE_PAGINA = 50;
export const MAX_PAGINAS = 5;
// Ventana en que se busca la publicación de un agendado, alrededor de su hora.
export const BUSCAR_ANTES_MS = 60 * 60 * 1000;
export const BUSCAR_DESPUES_MS = 6 * 60 * 60 * 1000;
// Comienzo del texto que se compara (normalizado) para reconocer la publicación en GET /posts.
const LARGO_COMPARADO = 60;
const normalizar = (t) => String(t ?? "").normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim().slice(0, LARGO_COMPARADO);
function mismoComienzo(a, b) {
  const x = normalizar(a);
  const y = normalizar(b);
  if (!x || !y) return false;
  const corto = Math.min(x.length, y.length);
  return corto >= Math.min(20, x.length) && x.slice(0, corto) === y.slice(0, corto);
}
// Texto del borrador de una agenda de GET /schedules (mismo cuerpo que POST /posts: draft.content.text), o null.
function textoDeBorrador(a) {
  const d = a?.draft;
  const texto = d?.content?.text ?? d?.post?.content?.text ?? d?.text ?? null;
  return typeof texto === "string" && texto.trim() ? texto : null;
}
// Resultado de buscarAgenda cuando varias agendas encajan (no se sabe cuál es la de la pieza).
export const esAgendaAmbigua = (r) => Boolean(r && typeof r === "object" && r.ambigua === true);
// Blotato no expone la cuota de publicación de Instagram: se devuelve un valor que no bloquea (la de Meta es 100/24 h).
export const CUOTA_BLOTATO = Object.freeze({ usados: 0, limite: 100 });

// Hashtag: # seguido de letras (con acentos), dígitos o _, al inicio o tras un carácter que no forme parte de una
// palabra ni de una URL (así el #ancla de https://x.com/a#ancla no cuenta).
const RE_HASHTAG = /(^|[^\p{L}\p{M}\p{N}_&/#])(#[\p{L}\p{M}\p{N}_]+)/gu;

// Deja como máximo `max` hashtags: conserva los primeros y quita los sobrantes (los del final), con el espacio que los
// precedía. Devuelve el texto y la lista de los quitados (vacía si no hacía falta tocar nada).
export function recortarHashtags(texto, max = MAX_HASHTAGS_BLOTATO) {
  const original = String(texto ?? "");
  let vistos = 0;
  const quitados = [];
  const recortado = original.replace(RE_HASHTAG, (todo, previo, etiqueta) => {
    vistos++;
    if (vistos <= max) return todo;
    quitados.push(etiqueta);
    return /[ \t]/.test(previo) ? "" : previo;
  });
  if (!quitados.length) return { texto: original, quitados };
  const limpio = recortado.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "");
  return { texto: limpio, quitados };
}

export function crearClienteBlotato({
  clave, cuentaId, usuarioEsperado = null, fetchImpl = fetch,
  esperar = (ms) => new Promise((r) => setTimeout(r, ms)), log = console,
  consultas = CONSULTAS_ESTADO, esperaMs = ESPERA_ESTADO_MS, tiempoMaximoMs = TIEMPO_MAXIMO_MS,
}) {
  const llave = String(clave ?? "").trim();
  const cuenta = String(cuentaId ?? "").trim();
  if (!llave) throw new Error("Blotato: falta la clave de la API (secreto blotato.claveSecreto)");
  if (!cuenta) throw new Error("Blotato: falta blotato.cuentaId (id de la cuenta de Instagram conectada en Blotato)");
  const esperado = usuarioEsperado ? String(usuarioEsperado).replace(/^@/, "").toLowerCase() : null;

  // La clave jamás sale en un mensaje: se tapa su valor exacto (también codificado) además de los patrones conocidos.
  const ocultar = (texto) => {
    let t = String(texto ?? "");
    for (const v of new Set([llave, encodeURIComponent(llave)])) if (v) t = t.split(v).join("[secreto]");
    return ocultarSecretos(t);
  };

  function errorDeApi(json, status) {
    const detalle = json?.message || json?.error?.message || (typeof json?.error === "string" ? json.error : "") || "";
    const codigo = json?.code ?? json?.error?.code ?? json?.errorCode ?? null;
    const texto = status === 401
      ? `Blotato rechazó la clave de la API (401): revisa el secreto de Blotato${detalle ? ` (${detalle})` : ""}`
      : `Blotato respondió ${status}${codigo !== null ? ` (código ${codigo})` : ""}: ${detalle || "sin detalle"}`;
    return Object.assign(new Error(ocultar(texto)), { status, codigo, detalle: ocultar(detalle) });
  }

  // `envio`: la llamada que crea la publicación. Un corte de red, un tiempo máximo agotado o un 5xx tras enviarla es
  // ErrorIncierto (pudo crearse): nunca se repite a ciegas. Un 4xx es un rechazo claro (no se creó nada).
  const senal = () => AbortSignal.timeout(tiempoMaximoMs);
  async function llamar(metodo, ruta, cuerpo = null, { envio = false } = {}) {
    const headers = { "blotato-api-key": llave, accept: "application/json" };
    if (cuerpo) headers["content-type"] = "application/json";
    let res;
    try {
      res = await fetchImpl(`${HOST_BLOTATO}${ruta}`, { method: metodo, headers, signal: senal(), ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}) });
    } catch (err) {
      if (envio) throw new ErrorIncierto(ocultar(`sin respuesta de Blotato tras enviar la publicación (${err.message})`));
      throw new Error(ocultar(`no se pudo contactar con Blotato (${err.message})`));
    }
    const json = await res.json().catch(() => ({}));
    if (res.ok) return json;
    const error = errorDeApi(json, res.status);
    if (envio && res.status >= 500) throw new ErrorIncierto(`${error.message} tras enviar la publicación: pudo crearse o no`);
    throw error;
  }

  // Identidad: la cuenta configurada debe estar conectada en Blotato con esa clave. Sin ella se lanza (la corrida no
  // publica en Instagram); PUBLICAR compara además el usuario con marca.usuario.
  async function perfil() {
    const r = await llamar("GET", "/users/me/accounts?platform=instagram");
    const items = Array.isArray(r?.items) ? r.items : [];
    const propia = items.find((c) => String(c?.id) === cuenta);
    if (!propia) {
      const hay = items.map((c) => `@${c?.username || "?"} (${c?.id ?? "?"})`).join(", ") || "ninguna";
      throw new Error(ocultar(`la cuenta ${cuenta} no está conectada en Blotato con esta clave (cuentas de Instagram conectadas: ${hay})`));
    }
    const username = String(propia.username || "").replace(/^@/, "");
    return { username, userId: cuenta, coincideId: true, coincideUsuario: esperado === null ? undefined : username.toLowerCase() === esperado };
  }

  const cuota = async () => ({ ...CUOTA_BLOTATO });

  async function imagenPublica(url) {
    try {
      const res = await fetchImpl(url, { method: "HEAD", signal: senal() });
      return res.status === 200;
    } catch {
      return false;
    }
  }

  async function subirMedio(url) {
    let r;
    try { r = await llamar("POST", "/media", { url }); }
    catch (err) { throw new Error(ocultar(`Blotato no pudo bajar la imagen ${url} para alojarla${err.codigo !== null && err.codigo !== undefined ? ` (código ${err.codigo})` : ""}: ${err.detalle || err.message}`)); }
    if (!r?.url) throw new Error(`Blotato no devolvió la URL alojada de ${url}`);
    return String(r.url);
  }

  // Solo un error de BAJAR el medio lleva al reintento por /media: código 90009 o un texto explícito («could not be
  // fetched», o «media» junto a fetch/download). Cualquier otro rechazo que mencione la imagen es un error sin reintento.
  const esErrorDeMedio = (err) => {
    if (Number(err?.codigo) === 90009) return true;
    const t = String(err?.detalle || "");
    return /could not be fetched/i.test(t) || (/media/i.test(t) && /fetch|download/i.test(t));
  };

  // Nota para el destino cuando el caption se recortará a 5 hashtags (el texto aprobado se guarda tal cual).
  function notaCaption(caption) {
    const { quitados } = recortarHashtags(caption);
    return quitados.length ? `caption recortado a ${MAX_HASHTAGS_BLOTATO} hashtags por Blotato (se quitaron ${quitados.join(" ")})` : null;
  }

  // Crea la publicación (la envía ya, o la agenda con `scheduledTime`, ISO UTC, en la raíz del cuerpo). Si Blotato rechaza
  // el medio, reintenta UNA vez con las imágenes alojadas en Blotato (POST /media). Devuelve la respuesta del 201.
  async function crearPublicacion({ imageUrls, caption, scheduledTime = null }) {
    const urls = (imageUrls || []).map(String);
    if (!urls.length) throw new Error("Blotato: la publicación no tiene ninguna imagen");
    if (urls.length > MAX_IMAGENES_BLOTATO) throw new Error(`Blotato admite como máximo ${MAX_IMAGENES_BLOTATO} imágenes por carrusel (hay ${urls.length})`);
    const { texto, quitados } = recortarHashtags(caption);
    if (quitados.length) log.warn(`Blotato: Instagram admite como máximo ${MAX_HASHTAGS_BLOTATO} hashtags; se quitan del caption ${quitados.join(" ")}.`);
    const cuerpo = (mediaUrls) => ({
      post: { accountId: cuenta, content: { text: texto, mediaUrls, platform: "instagram" }, target: { targetType: "instagram" } },
      ...(scheduledTime ? { scheduledTime } : {}),
    });
    let r;
    try {
      r = await llamar("POST", "/posts", cuerpo(urls), { envio: true });
    } catch (err) {
      if (err?.incierto || !esErrorDeMedio(err)) throw err;
      log.warn(`Blotato no aceptó las imágenes por su URL pública (${err.message}); se reintenta una vez alojándolas en Blotato.`);
      const alojadas = [];
      for (const u of urls) alojadas.push(await subirMedio(u));
      r = await llamar("POST", "/posts", cuerpo(alojadas), { envio: true });
    }
    if (!r?.postSubmissionId) throw new ErrorIncierto(`Blotato aceptó ${scheduledTime ? "el agendado" : "el envío"} pero no devolvió postSubmissionId: no se puede seguir la publicación`);
    return r;
  }

  // Crea (y por tanto envía) la publicación. Devuelve el postSubmissionId: el id de seguimiento que PUBLICAR guarda como
  // contenedorId.
  async function enviarPublicacion({ imageUrls, caption }) {
    return String((await crearPublicacion({ imageUrls, caption })).postSubmissionId);
  }

  // Agenda la publicación para `hora` (Blotato la publica a esa hora exacta). Una imagen (`imageUrl`), varias (`hijos` o
  // `imageUrls`, carrusel en orden). Devuelve { postSubmissionId, hora } (hora en ISO UTC, la que devuelve Blotato). Un corte de red o un 5xx tras
  // el POST es ErrorIncierto: pudo quedar agendado, nunca se repite a ciegas.
  async function agendarPublicacion({ imageUrl = null, hijos = null, imageUrls = null, texto, caption, hora }) {
    const t = Date.parse(hora);
    if (Number.isNaN(t)) throw new Error(`Blotato: hora de agenda inválida (${hora})`);
    const urls = imageUrls || hijos || (imageUrl ? [imageUrl] : []);
    const scheduledTime = new Date(t).toISOString();
    const r = await crearPublicacion({ imageUrls: urls, caption: texto ?? caption, scheduledTime });
    // La hora que cuenta es la que Blotato devuelve (scheduledTime del 201); sin ella, la pedida.
    const devuelta = Date.parse(r.scheduledTime);
    return { postSubmissionId: String(r.postSubmissionId), hora: Number.isNaN(devuelta) ? scheduledTime : new Date(devuelta).toISOString() };
  }

  // Id de la agenda de esta cuenta para `hora` (mismo instante) cuyo borrador empieza como `extracto` (normalizado), o
  // null. Dos piezas pueden ir al mismo instante: si hay más de una candidata, { ambigua: true, ids } (no se borra
  // ninguna). Un borrador sin texto legible solo vale si es la única agenda de la cuenta en ese instante. GET /schedules
  // solo lista las futuras, en orden ascendente: se deja de paginar al pasar la hora buscada; como mucho MAX_PAGINAS.
  async function buscarAgenda({ hora, extracto = null }) {
    const t = Date.parse(hora);
    if (Number.isNaN(t)) throw new Error(`Blotato: hora de agenda inválida (${hora})`);
    const candidatas = [];
    let cursor = null;
    for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
      const q = new URLSearchParams({ limit: String(LIMITE_PAGINA) });
      if (cursor) q.set("cursor", cursor);
      const r = await llamar("GET", `/schedules?${q}`);
      const items = Array.isArray(r?.items) ? r.items : [];
      for (const a of items) {
        if (String(a?.account?.id ?? "") === cuenta && Date.parse(a?.scheduledAt) === t && !candidatas.some((c) => String(c.id) === String(a.id))) candidatas.push(a);
      }
      if (items.some((a) => Date.parse(a?.scheduledAt) > t)) break;
      cursor = r?.cursor ? String(r.cursor) : null;
      if (!cursor || !items.length) break;
    }
    const ids = (lista) => lista.map((a) => String(a.id));
    if (!candidatas.length) return null;
    if (!extracto) return candidatas.length === 1 ? String(candidatas[0].id) : { ambigua: true, ids: ids(candidatas) };
    const conTexto = candidatas.filter((a) => textoDeBorrador(a) !== null);
    const sinTexto = candidatas.filter((a) => textoDeBorrador(a) === null);
    const coinciden = conTexto.filter((a) => mismoComienzo(extracto, textoDeBorrador(a)));
    if (coinciden.length + sinTexto.length === 0) return null;
    if (coinciden.length === 1 && !sinTexto.length) return String(coinciden[0].id);
    if (!coinciden.length && sinTexto.length === 1 && !conTexto.length) return String(sinTexto[0].id);
    return { ambigua: true, ids: ids([...coinciden, ...sinTexto]) };
  }

  // Cancela una agenda: "cancelada" (204) o "no-existe" (404: no existe o ya no es futura). Cualquier otro error lanza.
  async function cancelarAgenda(id) {
    const idAgenda = String(id ?? "").trim();
    if (!idAgenda) throw new Error("Blotato: falta el id de la agenda que se quiere cancelar");
    try {
      await llamar("DELETE", `/schedules/${encodeURIComponent(idAgenda)}`);
      return "cancelada";
    } catch (err) {
      if (err.status === 404) return "no-existe";
      throw err;
    }
  }

  // Publicación (o fallo) de esta cuenta en Instagram cerca de `hora` cuyo texto empieza igual que `texto`:
  // { estado: "publicado", url } | { estado: "fallido", mensaje } | null. Si hay varias, la más cercana a la hora.
  async function buscarPublicado({ hora, texto }) {
    const t = Date.parse(hora);
    if (Number.isNaN(t)) throw new Error(`Blotato: hora inválida (${hora})`);
    const candidatos = [];
    let cursor = null;
    for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
      const q = new URLSearchParams({ since: new Date(t - BUSCAR_ANTES_MS).toISOString(), until: new Date(t + BUSCAR_DESPUES_MS).toISOString() });
      q.append("status", "published");
      q.append("status", "failed");
      q.set("platform", "instagram");
      q.set("limit", String(LIMITE_PAGINA));
      if (cursor) q.set("cursor", cursor);
      const r = await llamar("GET", `/posts?${q}`);
      const items = Array.isArray(r?.items) ? r.items : [];
      for (const p of items) {
        if (String(p?.account?.id ?? "") !== cuenta || !mismoComienzo(texto, p?.text)) continue;
        const tipo = p?.state?.type;
        if (tipo !== "published" && tipo !== "failed") continue;
        const cuando = Date.parse(p.postTime);
        candidatos.push({ p, distancia: Number.isNaN(cuando) ? Infinity : Math.abs(cuando - t) });
      }
      cursor = r?.cursor ? String(r.cursor) : null;
      if (!cursor || !items.length) break;
    }
    if (!candidatos.length) return null;
    const { p } = candidatos.sort((a, b) => a.distancia - b.distancia)[0];
    if (p.state.type === "published") return { estado: "publicado", url: p.state.postUrl ? String(p.state.postUrl) : "" };
    return { estado: "fallido", mensaje: ocultar(p.state.errorMessage || "sin detalle") };
  }

  async function estadoPublicacion(id) {
    const r = await llamar("GET", `/posts/${encodeURIComponent(id)}`);
    return { status: String(r?.status || ""), publicUrl: r?.publicUrl ? String(r.publicUrl) : "", errorMessage: r?.errorMessage ? String(r.errorMessage) : "" };
  }

  // Espera acotada de la confirmación. published → { idMedia (el postSubmissionId), permalink }; failed → Error con el
  // errorMessage; agotada (o sin poder consultar) → ErrorIncierto con contenedorId: NUNCA se reenvía (duplicaría el post).
  async function esperarPublicacion(id, { intentos = consultas, espera = esperaMs } = {}) {
    let ultimo = "sin consultar";
    for (let i = 0; i < intentos; i++) {
      await esperar(Math.max(espera, ESPERA_ESTADO_MS));
      let e;
      try { e = await estadoPublicacion(id); }
      catch (err) { ultimo = `consulta fallida: ${err.message}`; continue; }
      if (e.status === "published") return { idMedia: String(id), permalink: e.publicUrl };
      if (e.status === "failed") throw new Error(ocultar(`Blotato no pudo publicar en Instagram: ${e.errorMessage || "sin detalle"}`));
      ultimo = e.status || "sin estado";
    }
    throw Object.assign(new ErrorIncierto(ocultar(`Blotato no confirmó la publicación ${id} tras ${intentos} consultas (último estado: ${ultimo}); se comprueba en la próxima corrida`)), { contenedorId: String(id) });
  }

  // Evidencia para reconciliar (misma forma que el cliente de Graph): published → PUBLISHED con su enlace; failed → ERROR
  // con el errorMessage; in-progress o scheduled → EN_CURSO (Blotato aún lo tiene en marcha: no se reenvía); no
  // encontrado o sin estado → DESCONOCIDO. Un corte de red o un tiempo máximo agotado lanza (la corrida no decide nada).
  async function estadoContenedor(id) {
    let e;
    try { e = await estadoPublicacion(id); }
    catch (err) {
      if (err.status && err.status < 500 && err.status !== 401 && err.status !== 429) return { estado: "DESCONOCIDO", detalle: err.message };
      throw err;
    }
    if (e.status === "published") return { estado: "PUBLISHED", detalle: "", permalink: e.publicUrl };
    if (e.status === "failed") return { estado: "ERROR", detalle: ocultar(e.errorMessage) };
    if (e.status === "in-progress" || e.status === "scheduled") return { estado: "EN_CURSO", detalle: `Blotato informa «${e.status}»` };
    return { estado: "DESCONOCIDO", detalle: `Blotato informa «${e.status || "sin estado"}»` };
  }

  // Interfaz de una sola llamada (envía y espera), por compatibilidad con los clientes antiguos.
  async function publicarImagen({ imageUrl, caption }) {
    return esperarPublicacion(await enviarPublicacion({ imageUrls: [imageUrl], caption }));
  }

  return {
    envioEnUnPaso: true, via: "blotato", perfil, cuota, imagenPublica, notaCaption, enviarPublicacion, esperarPublicacion, estadoContenedor, publicarImagen,
    agendarPublicacion, buscarAgenda, cancelarAgenda, buscarPublicado,
  };
}
