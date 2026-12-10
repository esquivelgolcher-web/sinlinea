# Sin Línea «escrita» + glosa G1 + publicación automática — plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: usar superpowers:subagent-driven-development (recomendado) o superpowers:executing-plans para ejecutar este plan tarea por tarea. Los pasos usan casillas (`- [ ]`).

**Meta:** Sin Línea publica sola, en la siguiente franja libre, posts de estilo «publicación escrita» con la foto real de la nota (sin IA) y dos glosas de La Garza al día en el mismo estilo.

**Arquitectura:**
- **Plantilla nueva `escrita`** (`templates/escrita.html`) con dos modos, noticia y glosa, enrutada desde `renderizarPost` y `renderizarGlosa`.
- **Módulo nuevo `src/lib/fotos.mjs`** que busca, filtra (IA, genéricas, tamaño) y guarda la foto de la nota en `fotos/<id>.jpg`.
- **Módulo nuevo `src/lib/autoaprobar.mjs`**:
  - programa los posts recién generados cuando la cuenta tiene `automatico.aprobar`;
  - descarta los automáticos que llevan más de 3 h vencidos.
- **Las demás cuentas no cambian:** todo se activa por configuración de cuenta.

**Tecnología:** Node ESM, Playwright (Chromium), sharp, `node --test`.

**Diseño:** `docs/superpowers/specs/2026-12-10-sinlinea-escrita-autopublicar-design.md`. Quien ejecute el plan lee los dos documentos.

## Restricciones globales

- Solo cambia el comportamiento de la cuenta `sinlinea`. Para luiseskivelgolcher, leopopexiv y lawebazone: mismas plantillas, misma aprobación manual, mismas huellas de imagen.
- Nunca una imagen de IA en Sin Línea: sin Gemini (`ilustraciones.activo: false`) y descartando la `og:image` ante cualquier señal de IA.
- Crédito visible: «Foto: <medio>» en la imagen y en el caption.
- Letra Instrument Sans (OFL), en `assets/fonts/InstrumentSans-Variable.ttf`, con su licencia añadida a `assets/fonts/LICENCIA.txt`. Copiarla de `C:/Users/esqui/AppData/Local/Temp/claude/s/443590023373/scratchpad/fuentes/Instrument.ttf` (descargada de github google/fonts `ofl/instrumentsans`).
- Medidas de la maqueta aprobada (E y G1):
  - márgenes laterales de 70 px; cabecera a 80–86 px del borde superior;
  - avatar de 92 px; nombre en 700 a 36 px; usuario en 400 a 30 px, color #6b7280;
  - titular en 500 a 64 px, interlineado 1.2, color #0f1419;
  - versos de la glosa en 500 a 54 px, interlineado 1.28;
  - firma en cursiva 500 a 32 px, color #6b7280: texto exacto «— La Garza María, comentarista del Palacio»;
  - foto con radio de 28 px y `object-fit: cover`: 760 px de alto en noticia, unos 560 px en glosa;
  - pie en 22 px, color #8b8f96.
- Freno de noticia vieja: **3 horas** después de la hora programada.
- Franjas de Sin Línea: 07:00, 09:30, 12:00, 14:30, 17:00, 19:30, hora de Panamá.
- Código y comentarios en español, como el resto del repo. Mensajes de commit en español, terminados en `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Trabajar en la rama `sinlinea-escrita` del worktree `C:/Users/esqui/AppData/Local/Temp/claude/s/443590023373/scratchpad/slm`.
  - `node_modules`: enlazar el de `C:/Users/esqui/Downloads/sinlinea/node_modules` con una unión (junction). **Antes de borrar el worktree, quitar la unión.**
  - No tocar `C:/Users/esqui/Downloads/sinlinea`, que está en la rama `moderno-leopope` con cambios sin commit.
- Sin push a `main` sin el visto bueno de Luis (Tarea 8).

## Focos de revisión

1. **Cola acumulada.** Si la publicación falló días seguidos, los posts automáticos con más de 3 h de retraso se descartan y no salen en ráfaga. Prueba en la Tarea 6.
2. **`og:image` rara.** Puede venir relativa (`/img/x.jpg`), sin protocolo (`//cdn…`) o con `&amp;` en la URL. Hay que resolverla contra la URL del artículo y decodificar las entidades. Prueba en la Tarea 3.
3. **Texto largo en `escrita`**, con foto y sin foto, en modo noticia y en modo glosa. La letra se achica, y si aun así no cabe, sale `TEXTO_NO_CABE` con el `campo` correcto (`titular` o `glosa`). Prueba en la Tarea 2.
4. **Varios posts en la misma corrida** (noticias + glosa): reciben franjas distintas, porque cada programado de la corrida cuenta como ocupado. Prueba en la Tarea 5.
5. **Las demás cuentas no notan nada:** un post sin `foto` conserva su `hashImagen`, y una cuenta sin `automatico.aprobar` deja sus posts en `borrador`. Pruebas en las Tareas 1 y 5.

---

### Tarea 1: `escrita` como plantilla conocida y el campo `foto` del post

**Archivos:**
- Modificar: `src/lib/plantillas.mjs` (`PLANTILLAS`, `NOMBRES_PLANTILLA`, `elegirPlantilla`)
- Modificar: `src/lib/config.mjs:136-138` (validación de `marca.plantillas`)
- Modificar: `src/lib/posts.mjs` (`validarPost`, nueva `rutaFoto`, `archivar`)
- Modificar: `src/lib/estados.mjs:32` (`hashImagen`)
- Pruebas: `tests/plantillas.test.mjs`, `tests/posts.test.mjs`, `tests/estados.test.mjs`, `tests/config.test.mjs` (añadir casos a los existentes)

**Interfaces:**
- Produce:
  - `PLANTILLAS = ["foto","dato","titular","escrita"]`
  - `NOMBRES_PLANTILLA.escrita = "Escrita"`
  - `rutaFoto(id: string) -> "fotos/<id>.jpg"`
  - Campo de post `foto: null | { ruta: string, origen: string(http/https), medio: string, ancho?: number, alto?: number }`

- [ ] **Paso 1: Escribir las pruebas que fallan**
  - `elegirPlantilla({ permitidas: ["escrita"], anteriores: [{ plantilla: "escrita", creado: "2026-12-10T12:00:00Z" }] })` devuelve `"escrita"`.
  - `elegirPlantilla({ permitidas: ["foto","dato","titular"], dato: null, anteriores: [] })` sigue devolviendo `"foto"`.
  - Config con `marca.plantillas: ["escrita"]` es válida. Con `[]` o con `["inventada"]`, error.
  - `validarPost` acepta `foto: null`, acepta `foto: { ruta: "fotos/x.jpg", origen: "https://a.com/f.jpg", medio: "La Prensa" }` y rechaza `foto: { ruta: 5 }` y `foto: { ruta: "fotos/x.jpg", origen: "ftp://x", medio: "M" }`.
  - `hashImagen(postSinFoto, 1)` es idéntico antes y después del cambio: fijarlo con el valor literal que da hoy `tests/fixtures/post-ejemplo.json`.
  - `hashImagen({ ...p, plantilla: "escrita", foto: A }, 1)` es distinto de `hashImagen({ ...p, plantilla: "escrita", foto: B }, 1)` cuando cambia `foto.ruta`.
  - `rutaFoto("abc") === "fotos/abc.jpg"`.
  - `archivar` borra `fotos/<id>.jpg` si existe y no falla si no existe.

- [ ] **Paso 2: Ejecutarlas y ver que fallan**
  - Ejecutar: `node --test tests/plantillas.test.mjs tests/posts.test.mjs tests/estados.test.mjs tests/config.test.mjs`
  - Esperado: fallan los casos nuevos.

- [ ] **Paso 3: Implementar**
  - `elegirPlantilla`: si `permitidas` incluye `"escrita"`, devuelve `"escrita"`. Va antes de la regla de solo foto.
  - `config.mjs`: `marca.plantillas` debe ser un array no vacío con elementos de `PLANTILLAS`. Se quita la exigencia de que incluya `"foto"`.
  - `hashImagen`: si `plantilla === "escrita"`, añade `JSON.stringify(["escrita", post.foto?.ruta ?? null])`. Las demás plantillas no añaden nada nuevo.

- [ ] **Paso 4: Ejecutar `npm test`**
  - Esperado: todo en verde, incluidas las 546 pruebas previas.

- [ ] **Paso 5: Commit** `plantillas: «escrita» y campo foto del post`

---

### Tarea 2: Plantilla `templates/escrita.html` y su render (noticia y glosa)

**Archivos:**
- Crear: `templates/escrita.html` (`<html data-version="1">`)
- Crear: `assets/fonts/InstrumentSans-Variable.ttf`. Modificar `assets/fonts/LICENCIA.txt`.
- Modificar: `src/lib/render.mjs`:
  - `RUTA_PLANTILLA_ESCRITA`, `datosDeEscrita`, `construirHtmlEscrita`, `renderizarEscrita`;
  - enrutamiento en `renderizarPost` (:134) y `renderizarGlosa` (:324);
  - `MENSAJES_NO_CABE_ESCRITA`.
- Modificar: `src/lib/config.mjs` (`glosas.diseno` ∈ `["garza","escrita"]`, por defecto `"garza"`)
- Modificar: `src/regenerar.mjs:30` (`versionDe` lee `escrita.html` para la plantilla `escrita` y para la glosa con `diseno: "escrita"`)
- Prueba: `tests/escrita.integration.mjs` (añadirla al script `test:render` de `package.json`), más casos en `tests/config.test.mjs` y `tests/regenerar.test.mjs`

**Interfaces:**
- Consume: `rutaFoto`, el campo `foto` y `plantilla: "escrita"` (Tarea 1).
- Produce:
  - `datosDeEscrita(post, config, { logoUrl }) -> { modo: "noticia"|"glosa", nombre, usuario, logoUrl, iniciales, titular, versos, firma, fotoUrl: string|null, pie }`
  - `renderizarEscrita(post, { config, navegador, raiz, destino })`: mismo resultado que `renderizarTarjeta`, `{ ruta, url, hash, version, estilo, renderizada }`.
- Cómo se llenan los datos:
  - `nombre = config.marca.nombre` y `usuario = config.marca.usuario`.
  - `fotoUrl = post.foto?.ruta ?? null`: ruta relativa a `raiz`, resuelta por `<base href="__BASE__">`.
  - En modo noticia, `pie = "Foto: " + foto.medio`, o `""` si no hay foto.
  - En modo glosa:
    - `versos = post.glosa.versos`;
    - `firma = "— " + config.glosas.personaje.nombre + ", " + config.glosas.personaje.cargo` (para Sin Línea: «— La Garza María, comentarista del Palacio»);
    - `pie = "Sobre: " + post.glosa.sobre.titular`, más `" · Foto: " + foto.medio` si hay foto.

- [ ] **Paso 1: Escribir las pruebas que fallan** en `tests/escrita.integration.mjs`. Usar el patrón de `tests/tarjeta.integration.mjs`: Chromium real y `raizTemporal()` que copia `templates/escrita.html`, `assets/fonts/*` y una foto de prueba `tests/fixtures/foto-nota.jpg` (1200×800).
  - «noticia con foto»: JPEG de 1080×1350; la `version` es 1; dos renders iguales dan el mismo `hash`.
  - «noticia sin foto»: no hay ningún `<img>` ni bloque de foto visible.
    - `document.querySelector(".foto")` es null o tiene `display: none`.
    - El titular mide al menos 64 px.
  - «glosa con foto»:
    - el texto de `.firma` es «— La Garza María, comentarista del Palacio»;
    - `.pie` empieza por «Sobre: »;
    - `.versos` tiene 4 líneas.
  - «el titular largo se achica»: con un titular de 65 caracteres, el tamaño final es menor que 64 px y no lanza error.
  - «no cabe»:
    - un titular de 400 caracteres lanza `err.code === "TEXTO_NO_CABE"` con `err.campo === "titular"`;
    - cuatro versos de 120 caracteres en modo glosa dan `err.campo === "glosa"`.
  - `renderizarPost` con un post `plantilla: "escrita"` usa `escrita.html`: lo prueba `version === 1` y `.perfil` presente.
  - `renderizarGlosa` con `config.glosas.diseno === "escrita"` usa `escrita.html`; con `"garza"` (o sin el campo) sigue usando `garza.html`.
  - Guardar vistas en `temp/preview-escrita-*.jpg` para revisarlas a ojo.

- [ ] **Paso 2: Ejecutar `node --test tests/escrita.integration.mjs`**
  - Esperado: falla, porque no existe la plantilla.

- [ ] **Paso 3: Implementar**
  - La plantilla sigue el contrato de las demás:
    - `data-version` en `<html>`, `<base href="__BASE__">` y `<script id="datos" type="application/json">`;
    - espera `document.fonts.ready`;
    - ajusta el texto con el mismo esquema `ajustar`/`cabeBloque` que `tarjeta.html`:
      - titular de 64 px hasta un mínimo de 44 px;
      - versos de 54 px hasta un mínimo de 38 px;
      - sin foto, el titular arranca en 80 px;
    - si no cabe, marca `body.dataset.error` con `"titular"` o `"glosa"`;
    - al final pone `body.dataset.listo = "1"`.
  - La firma usa la cursiva sintética del navegador: no hace falta un archivo italic.
  - `renderizarEscrita` reutiliza el flujo de `renderizarTarjeta` (:201-227): HTML temporal, espera, `dataset.error`, PNG → JPEG con sharp (calidad 88).

- [ ] **Paso 4: Ejecutar `node --test tests/escrita.integration.mjs` y `npm test`**
  - Esperado: todo en verde.
  - Mirar `temp/preview-escrita-*.jpg` y compararlo con `C:/Users/esqui/Downloads/sinlinea-maquetas/E_publicacion_escrita_1.jpg` y `Sin_Linea_glosa_2_opciones.jpg` (lado izquierdo).

- [ ] **Paso 5: Commit** `render: plantilla escrita (noticia y glosa G1) con Instrument Sans`

---

### Tarea 3: `src/lib/fotos.mjs`, la foto de la nota sin IA

**Archivos:**
- Crear: `src/lib/fotos.mjs`
- Modificar: `src/lib/fuentes.mjs` (`candidatosDesdeRss` añade `imagen: it.image || null` al candidato)
- Pruebas: `tests/fotos.test.mjs`, más fixtures nuevos:
  - `tests/fixtures/articulo-con-foto.html`: lleva `og:image` relativa con `&amp;`, `twitter:image` y un `<figure>` con `<img alt>` y `<figcaption>`;
  - `tests/fixtures/foto-ia.jpg`: un JPEG pequeño con XMP `Iptc4xmpExt:DigitalSourceType` = `http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia`, generado en la prueba con sharp `withMetadata`, o un buffer JPEG con un segmento APP1 XMP escrito a mano.

**Interfaces:**
- Produce, todas exportadas:
  - `candidatasDeArticulo(html: string, urlArticulo: string) -> Array<{ url: string, pie: string }>`
    - devuelve `og:image` y luego `twitter:image`, sin duplicados;
    - URL absoluta (resuelta con `new URL(x, urlArticulo)`) y entidades decodificadas;
    - `pie` junta el `alt` del `<img>` cuyo `src` contiene el nombre de archivo de la candidata con el `<figcaption>` de su `<figure>`, o queda en `""`.
  - `senalDeIA({ url, pie = "", bytes = null }) -> string | null`. Devuelve el motivo, o null si no hay señal:
    - URL o nombre de archivo, sin distinguir mayúsculas: `gemini`, `ai-generated`, `generated-image`, `dall-e`, `dalle`, `midjourney`, `chatgpt`, `firefly`, `stable-diffusion`;
    - bytes leídos como latin1 que contienen `trainedAlgorithmicMedia` o `algorithmicMedia` (cubre XMP/IPTC y los manifiestos C2PA);
    - pie: `/\bIA\b/` (sensible a mayúsculas) o `/inteligencia artificial|generad[ao]s? (con|por)|ilustraci[oó]n|imagen ilustrativa/i`.
  - `esGenerica(url, fotosUsadas: Set<string>) -> boolean`: true si `fotosUsadas.has(url)` o si el nombre del archivo cumple `/logo|default|placeholder|share|og-image|fallback/i`.
  - `descargarImagen(url, { fetchImpl = fetch, timeoutMs = 20000, maxBytes = 8_000_000 }) -> Promise<Buffer>`: lanza si el estado no es 2xx, si `content-type` no es `image/*` o si se pasa de `maxBytes`.
  - `obtenerFotoDeNota({ id, url, imagenRss = null, medio, raiz, dirFotos = "fotos", fotosUsadas = new Set(), fetchText, fetchImpl = fetch, log = null }) -> Promise<{ foto: null | { ruta, origen, medio, ancho, alto }, descartes: Array<{ url, motivo }> }>`.
    - Orden: candidatas del artículo, que se baja con `fetchText(url, { timeoutMs: 15000, retries: 0, accept: "text/html,application/xhtml+xml" })`; si falla la descarga, se sigue solo con `imagenRss`, y al final va `imagenRss`.
    - Gana la primera que pasa todo:
      - sin señal de IA en la URL ni en el pie;
      - no es genérica;
      - se descarga;
      - sin señal de IA en los bytes;
      - sharp la lee como `jpeg`, `png` o `webp`, con un ancho de al menos 600.
    - Se guarda con sharp en `<raiz>/<dirFotos>/<id>.jpg` (JPEG de calidad 85, ancho máximo 1600, sin metadatos) y `ruta` es `"<dirFotos>/<id>.jpg"`.
  - `conCreditoFoto(caption: string, foto) -> string`: si `foto` existe y el caption no contiene `foto.medio`, añade `"\n\nFoto: " + foto.medio` antes de la línea de hashtags (la que empieza por `#`); si no, devuelve el caption igual.

- [ ] **Paso 1: Escribir las pruebas que fallan** en `tests/fotos.test.mjs`
  - `candidatasDeArticulo(fixture, "https://www.prensa.com/politica/nota-1/")`:
    - `[0].url` es absoluta, sin `&amp;`;
    - `[1]` es la de twitter;
    - `[0].pie` contiene el texto del figcaption.
  - `senalDeIA`:
    - con `{ url: "https://x.com/wp/gemini-generated-image-abc.jpg" }` devuelve un texto;
    - con `{ url: "https://x.com/foto.jpg", pie: "Imagen generada con IA" }` devuelve un texto;
    - con `{ url: "https://x.com/foto.jpg", bytes: fotoIA }` devuelve un texto;
    - con `{ url: "https://x.com/media.jpg", pie: "El ministro en la Asamblea" }` devuelve `null`;
    - con `pie: "Sería ideal"` devuelve `null`: «ia» dentro de una palabra no cuenta.
  - `esGenerica`:
    - true para `"https://x.com/logo-prensa.png"`;
    - true para una URL que ya está en `fotosUsadas`;
    - false para `"https://x.com/2026/12/mina.jpg"`.
  - `obtenerFotoDeNota` con un `fetchText` falso que sirve el fixture y un `fetchImpl` falso que sirve `tests/fixtures/foto-nota.jpg`:
    - `foto.ruta === "fotos/<id>.jpg"`;
    - el archivo existe;
    - `foto.medio` es el que se pasó.
  - Si la `og:image` es de IA y la de twitter es buena, gana la de twitter y `descartes[0].motivo` está definido.
  - Si `fetchText` lanza y `imagenRss` es buena, se usa `imagenRss`.
  - Imagen de 400 px de ancho, o todas de IA: `foto === null`.
  - `conCreditoFoto("Texto\n\n#Panamá", { medio: "La Prensa" })` da `"Texto\n\nFoto: La Prensa\n\n#Panamá"`. Un caption que ya contiene «La Prensa» queda igual.
  - `fuentes`: el candidato sacado de `tests/fixtures/laprensa.xml` trae `imagen` con la URL de `media:content`.

- [ ] **Paso 2: Ejecutar `node --test tests/fotos.test.mjs`**
  - Esperado: falla, porque no existe el módulo.

- [ ] **Paso 3: Implementar** las funciones con las firmas de arriba. Reutilizar `meta()` y `decodeEntities` de `articulo.mjs` y `rss.mjs`.

- [ ] **Paso 4: Ejecutar `npm test`**
  - Esperado: todo en verde.

- [ ] **Paso 5: Commit** `fotos: foto real de la nota con filtro de IA, genéricas y tamaño`

---

### Tarea 4: Generar con foto (noticias y glosas)

**Archivos:**
- Modificar: `src/generar.mjs`:
  - `ejecutarGenerar` (:27, bucle :103-164): nueva dependencia `obtenerFoto = null`;
  - `ejecutarGenerarGlosas` (:252): la glosa copia `foto: sobre.foto ?? null`;
  - `generarCuentas` (:334) y `main` (:388): conectar `obtenerFotoDeNota`.
- Modificar: `.github/workflows/generar.yml:95` y `.github/workflows/regenerar.yml:66`: añadir `fotos` al `git add`.
- Prueba: `tests/generar.test.mjs` y `tests/glosas-generar.test.mjs` (casos nuevos)

**Interfaces:**
- Consume:
  - `obtenerFotoDeNota`, `conCreditoFoto` (Tarea 3);
  - la plantilla `escrita` (Tareas 1 y 2).
- Conexión en `main`:
  - `obtenerFoto: (args) => obtenerFotoDeNota({ ...args, fetchText, fetchImpl: fetch, raiz })`;
  - en dry-run, `dirFotos: "temp/dry-run/fotos"`.
- `fotosUsadas`: un `Set` con `p.foto.origen` de los posts de la cuenta que ya existen.

- [ ] **Paso 1: Escribir las pruebas que fallan**
  - Cuenta `sinlinea` con `marca.plantillas: ["escrita"]` y `obtenerFoto` falso que devuelve `{ foto: { ruta: "fotos/x.jpg", origen: "https://a/f.jpg", medio: "La Prensa" }, descartes: [] }`:
    - el post escrito tiene `plantilla: "escrita"` y `foto.medio: "La Prensa"`;
    - su caption contiene «Foto: La Prensa»;
    - no se llamó a `ilustrador.generar`.
  - `obtenerFoto` que devuelve `{ foto: null }`: el post se crea igual, con `foto: null`, y se renderiza.
  - `obtenerFoto` que lanza: el post se crea con `foto: null` y se escribe un `log.warn`. La corrida no se cae.
  - Una cuenta con `["foto","dato","titular"]` nunca llama a `obtenerFoto`.
  - Glosa sobre una noticia con `foto`: `post.foto` es igual a `sobre.foto`.

- [ ] **Paso 2: Ejecutar `node --test tests/generar.test.mjs tests/glosas-generar.test.mjs`**
  - Esperado: fallan los casos nuevos.

- [ ] **Paso 3: Implementar**
  - Después de elegir la plantilla (:115-126) y antes del render, si `plantillaDe(post) === "escrita" && obtenerFoto`:
    1. llamar con `{ id: post.id, url: candidato.url, imagenRss: candidato.imagen, medio: candidato.medio, fotosUsadas }`;
    2. asignar `post.foto`;
    3. aplicar `conCreditoFoto` al caption.
  - Envolver la llamada en try/catch con `log.warn`.

- [ ] **Paso 4: Ejecutar `npm test`**
  - Esperado: todo en verde.

- [ ] **Paso 5: Commit** `generar: foto de la nota para la plantilla escrita y para sus glosas`

---

### Tarea 5: Aprobación automática

**Archivos:**
- Crear: `src/lib/autoaprobar.mjs`
- Modificar: `src/generar.mjs`:
  - después de `renderOk` en `ejecutarGenerar` (:140-160) y en `ejecutarGenerarGlosas` (:317-323);
  - el tope de pendientes (:57-63) se ignora cuando la aprobación automática está activa;
  - se actualiza el comentario de :247-251.
- Modificar: `src/lib/config.mjs:147-153` (`validarAutomatico` admite `aprobar` booleano)
- Modificar: `src/lib/cuenta.mjs:167-169,200-206` (`configDesdeFormulario` conserva `automatico.aprobar`)
- Modificar: `panel/app.js:421`: tras «Programado: …», añadir « · automático» si `post.aprobacion?.modo === "automatico"`.
- Pruebas: `tests/autoaprobar.test.mjs`, más casos en `tests/generar.test.mjs`, `tests/glosas-generar.test.mjs`, `tests/config.test.mjs` y `tests/cuenta.test.mjs`

**Interfaces:**
- Consume:
  - `aprobar(post, isoHora, ahoraIso)` (`estados.mjs:81`);
  - `franjasOcupadas(posts)` y `siguienteFranjaLibre({ franjas, ocupadas, ahora, zonaHoraria })` (`franjas.mjs`).
- Produce:
  - `aprobacionAutomaticaActiva(config) -> boolean`: `automatico.aprobar === true && automatico.publicar === true && automatico.pausa !== true && !config.archivada`. Usar el mismo campo de archivo que lee `publicarCuentas`.
  - `programarAutomatico(post, { config, ocupadas: string[], ahora: Date }) -> post`:
    1. hora = `siguienteFranjaLibre({ franjas: config.franjas, ocupadas, ahora, zonaHoraria: config.zonaHoraria })`;
    2. devuelve `aprobar(post, hora, ahoraIso)` más `aprobacion: { modo: "automatico", fecha: ahoraIso }`.
  - Nadie más escribe el campo `aprobacion`.

- [ ] **Paso 1: Escribir las pruebas que fallan**
  - `aprobacionAutomaticaActiva`:
    - true con `{ aprobar: true, publicar: true }`;
    - false con `publicar: false`, con `pausa: true` y sin `aprobar`.
  - `programarAutomatico` sobre un borrador, con `ahora` = 2026-12-10 10:00 Panamá y franjas de Sin Línea:
    - `estado === "programado"`;
    - `programado` es el ISO de las 12:00 Panamá (09:30 ya pasó; margen de 15 min);
    - `aprobacion.modo === "automatico"`.
  - Generar, con aprobación activa y dos posts en la corrida: los dos quedan programados en franjas distintas (12:00 y 14:30).
  - Generar, con aprobación activa y un render que falla: el post queda en `"error"` y no se programa.
  - Generar, con `aprobar: true` pero `publicar: false`: los posts quedan en `"borrador"`.
  - Generar, con aprobación activa, `maxBorradoresPendientes: 6` y 10 borradores viejos de la cuenta: igual genera.
  - Glosa, con aprobación activa: queda programada en una franja que no choca con las noticias de la misma corrida.
  - Config: `automatico.aprobar: "si"` da error; `true` es válido.
  - `configDesdeFormulario` con una cuenta que tiene `aprobar: true` y un formulario que solo manda `{ generar, publicar }`: el resultado conserva `aprobar: true`.

- [ ] **Paso 2: Ejecutar** las pruebas nuevas
  - Esperado: fallan.

- [ ] **Paso 3: Implementar**
  - En los dos generadores, si `aprobacionAutomaticaActiva(config)` y el post quedó en `borrador` con `imagen`, se pasa por `programarAutomatico`.
  - `ocupadas` empieza con `franjasOcupadas(posts de la cuenta)` y se le añade cada `programado` nuevo de la corrida. Hace falta el mismo arreglo entre noticias y glosas de una misma `generarCuentas`: pasarlo como opción `ocupadas` a `ejecutarGenerarGlosas`, o releer los posts del disco antes de las glosas.
  - Si `siguienteFranjaLibre` lanza (no hay franja en 14 días), se hace `log.warn` y el post queda en borrador.

- [ ] **Paso 4: Ejecutar `npm test`**
  - Esperado: todo en verde.

- [ ] **Paso 5: Commit** `aprobación automática por cuenta: programa en la siguiente franja libre`

---

### Tarea 6: Freno de noticia vieja en PUBLICAR

**Archivos:**
- Modificar: `src/lib/estados.mjs` (nueva `vencerAutomatico`)
- Modificar: `src/lib/autoaprobar.mjs` (nueva `vencidoAutomatico`)
- Modificar: `src/publicar.mjs:111-113` (filtro de vencidos antes de publicar)
- Pruebas: `tests/autoaprobar.test.mjs`, `tests/publicar.test.mjs`

**Interfaces:**
- Produce:
  - `HORAS_FRENO_AUTOMATICO = 3`
  - `vencidoAutomatico(post, ahora: Date, horas = HORAS_FRENO_AUTOMATICO) -> boolean`: true solo si se cumplen las tres condiciones:
    - `post.aprobacion?.modo === "automatico"`;
    - `post.estado === "programado"`;
    - `ahora - Date.parse(post.programado) > horas * 3600000`.
  - `vencerAutomatico(post, ahoraIso) -> post`: solo desde `programado`. Devuelve `estado: "descartado"`, `programado: null` y `descarte: { motivo: "vencido-automatico", fecha: ahoraIso }`.

- [ ] **Paso 1: Escribir las pruebas que fallan**
  - `vencidoAutomatico`:
    - con un post automático programado hace 2 h 59 min: false;
    - hace 3 h 01 min: true;
    - un post programado a mano hace 48 h: false.
  - `ejecutarPublicar` con un `ig` falso y 5 posts automáticos de `sinlinea`, programados hace 1, 2, 4, 24 y 48 h:
    - se publican solo los de 1 y 2 h, en orden;
    - los de 4, 24 y 48 h quedan en `descartado` con `descarte.motivo === "vencido-automatico"`, escritos en disco;
    - `ig` no se llamó para ellos.
  - Un post automático en `error` (paso instagram) que se reintenta con `reintentar` 5 h después de su hora vuelve a `programado` y la siguiente corrida de PUBLICAR lo descarta.
  - Un post `formato: "glosa"` programado y vigente se publica: confirmar que `esPublicable("glosa")` es true. Si no lo es, hacerlo publicable.
  - Con `pausa: true`, no se descarta nada: la pausa corta antes, como hoy.

- [ ] **Paso 2: Ejecutar** las pruebas
  - Esperado: fallan.

- [ ] **Paso 3: Implementar**
  - En `ejecutarPublicar`, después de las comprobaciones de pausa y destinos (:114-118) y antes de recorrer los vencidos:
    - cada post con `vencidoAutomatico` pasa por `vencerAutomatico` y se guarda con `escribirPost(dir, …)`;
    - deja un `log.info` con el id y las horas de retraso;
    - se quita de la lista.
  - El commit lo hace el `git add posts` que ya está en `publicar.yml`.

- [ ] **Paso 4: Ejecutar `npm test`**
  - Esperado: todo en verde.

- [ ] **Paso 5: Commit** `publicar: descarta los automáticos con más de 3 horas de retraso`

---

### Tarea 7: Limpieza de la cola y configuración de Sin Línea

**Archivos:**
- Crear: `src/limpiar-cola.mjs`. Script de CLI: `node src/limpiar-cola.mjs --cuenta sinlinea [--aplicar]`.
- Modificar: `cuentas/sinlinea/config.json`
- Modificar: `package.json` (script `"limpiar-cola": "node src/limpiar-cola.mjs"`)
- Prueba: `tests/limpiar-cola.test.mjs`

**Interfaces:**
- Consume: `quitarDeCola`, `descartar` y `escribirPost`.
- Produce: `limpiarCola({ dir = "posts", cuenta, ahora, aplicar = false, log }) -> { descartados: string[] }`.
  - Cada `borrador` y cada `programado` de la cuenta pasa a `descartado`, con `descarte: { motivo: "limpieza-2026-12-10", fecha }`. Los programados pasan antes por `quitarDeCola`.
  - Sin `aplicar`, solo lista lo que haría.
  - No borra archivos ni toca otras cuentas ni otros estados.

- [ ] **Paso 1: Escribir las pruebas que fallan**
  - Con 2 borradores y 2 programados de sinlinea, 1 borrador de leopopexiv y 1 publicado de sinlinea:
    - con `aplicar: true` hay exactamente 4 descartados, cada uno con `descarte.motivo`;
    - el de leopopexiv y el publicado no cambian;
    - sin `aplicar`, no cambia ningún archivo y `descartados.length === 4`.

- [ ] **Paso 2: Ejecutar `node --test tests/limpiar-cola.test.mjs`**
  - Esperado: falla.

- [ ] **Paso 3: Implementar** el script. Después, editar `cuentas/sinlinea/config.json`:
  - `"marca.plantillas": ["escrita"]`;
  - `"ilustraciones": { ...lo que tenga, "activo": false }`;
  - `"automatico": { "generar": true, "publicar": false, "aprobar": true }`. `publicar` sigue en false hasta la Tarea 8;
  - `"glosas": { ...lo que tenga, "activo": true, "porDia": 2, "diseno": "escrita", "personaje": { "nombre": "La Garza María", "cargo": "comentarista del Palacio" } }`. Conservar lo que ya tenga y verificar que el nombre y el cargo coinciden;
  - `"generar.maxBorradoresPorDia": 6`.

- [ ] **Paso 4: Comprobar**
  - `npm test` y `npm run test:render`: todo en verde.
  - Dry-run de generar: `node src/generar.mjs --cuenta sinlinea --dry-run`, o el flag equivalente que tenga `main`, con red real y sin `ANTHROPIC_API_KEY`. Si falta la clave, saltarlo y decirlo.
  - Revisar que no se llamó a Gemini.

- [ ] **Paso 5: Commit** `sinlinea: plantilla escrita, glosas G1 y aprobación automática (publicación aún apagada)`

---

### Tarea 8: Subir y activar (necesita a Luis)

- [ ] **Paso 1:** Pedirle a Luis el visto bueno para subir la rama a `main`.
- [ ] **Paso 2:** Con su sí:
  1. `git fetch` y `git rebase origin/main` (los workflows han escrito posts desde que se creó la rama);
  2. `npm test`;
  3. `npm run limpiar-cola -- --cuenta sinlinea`, primero en seco; enseñarle el número de posts a Luis; luego `--aplicar`;
  4. commit `sinlinea: limpieza de la cola vieja antes de publicar solo`;
  5. push a `main`.
- [ ] **Paso 3:** Lanzar GENERAR para `sinlinea` desde Actions. Comprobar que:
  - hay posts nuevos con `plantilla: "escrita"`, `foto` y crédito;
  - siguen en `borrador`, porque la publicación está apagada;
  - las imágenes se ven bien.

  Mandarle 2 o 3 a Luis.
- [ ] **Paso 4:** Cuando Luis tenga el token de Instagram de @sinlinea.pa y el GH_PAT nuevo:
  1. PROBAR INSTAGRAM tiene que salir en verde;
  2. poner `automatico.publicar: true` en `cuentas/sinlinea/config.json`;
  3. commit y push;
  4. vigilar la primera franja.
