# Sin Línea: plantilla «escrita» con la foto real de la nota y publicación automática sin revisión

Fecha: 2026-12-10. Pedido por Luis (operador). Afecta solo a la cuenta `sinlinea` (@sinlinea.pa).

## Por qué

- La gente le dice a Luis que los posts de Sin Línea «se ven muy IA». Las causas, de más a menos peso:
  - la ilustración inventada por Gemini que imita una foto de prensa;
  - la letra por defecto (Anton + Inter);
  - el mismo molde recargado en cada post: logo en círculo, etiqueta de sección, fecha, franja con el lema.
- Luis quiere que se vea **natural, como hecho por una persona, con otras letras y nada cargado**.
- Además quiere que Sin Línea **publique sola**. Hoy cada borrador espera aprobación en el panel y la cuenta nunca ha publicado nada.

## Metas

1. Una plantilla nueva, `escrita` (la maqueta «E · Publicación escrita» que Luis escogió):
   - fondo blanco;
   - arriba, avatar redondo con el logo, «Sin Línea» y «@sinlinea.pa», como la cabecera de un post de texto;
   - el titular como texto normal (no en mayúsculas), en Instrument Sans;
   - debajo, la foto real de la nota con esquinas redondeadas;
   - bajo la foto, «Foto: <medio>» en gris pequeño.
   - Nada más: sin bajada, sin etiqueta de sección, sin fecha, sin lema, sin franjas.
2. **La foto sale de la nota:** es la `og:image` de la página del artículo, que el sistema ya descarga para leer el texto.
3. **Nunca una imagen de IA en Sin Línea:**
   - no se llama a Gemini;
   - se descarta una `og:image` que el propio medio generó con IA (el caso visto: La Estrella publicó `gemini-generated-image-…jpg`).
4. **Sin foto utilizable, el post sale igual, solo con la cabecera y el titular**, como un tuit sin imagen.
5. **Publicación automática sin revisión:**
   - cada borrador que genera Sin Línea se programa solo en la siguiente franja libre (07:00, 09:30, 12:00, 14:30, 17:00, 19:30, hora de Panamá);
   - PUBLICAR lo publica a su hora;
   - sin margen para frenarlo: Luis escogió «directo, sin margen».
6. **Limpieza antes de encender:** los 25 programados viejos (septiembre y octubre) y los borradores pendientes de Sin Línea pasan a `descartado`, para que no salga noticia vieja.

## Fuera de alcance

- Las otras cuentas (`luiseskivelgolcher`, `leopopexiv`, `lawebazone`): ni su plantilla ni su forma de aprobar cambian.
- Carruseles, reels y glosas de Sin Línea: siguen como están (las glosas están apagadas).
- Las plantillas modernas de la rama local `moderno-leopope` no se integran aquí.

## Lo que sería un fracaso aunque funcione

- Que un post de Sin Línea salga con una imagen hecha con IA, sea nuestra o del medio.
- Que salga una noticia vieja (de la cola de septiembre u octubre) al encender la publicación.
- Que el cambio altere cómo se ven o se aprueban los posts de las otras cuentas.
- Que la plantilla vuelva a parecer molde cargado: si hay que añadir algo, se pregunta a Luis.

## Restricciones

- La foto del medio se usa con crédito visible («Foto: La Estrella de Panamá» / «Foto: La Prensa»). Luis aceptó el riesgo de derechos al escoger «foto de la nota» frente a «archivo libre».
- Las fotos de los medios son horizontales (~1200×800): en la plantilla van en un bloque y nunca se estiran a pantalla completa.
- Letra Instrument Sans (OFL), guardada en el repo como las demás (`assets/fonts`, con su licencia).
- La foto se guarda en el repo (como hoy las ilustraciones) para que REGENERAR pueda redibujar sin volver a bajarla y para que la imagen publicada no dependa del sitio del medio.
- Formato 1080×1350 JPEG, como el resto.
- Seguir el estilo del código: módulos con comentarios en español, pruebas con `node --test`, pruebas de render (`*.integration.mjs`).

## Enfoques considerados

1. **Plantilla nueva `escrita` en el sistema actual, activada solo para Sin Línea (elegido).** Reutiliza la descarga del artículo, el render con Playwright, REGENERAR, el panel y PUBLICAR. La autopublicación es una opción nueva de la configuración de la cuenta.
2. **Cambiar la plantilla `foto` para todas las cuentas.** Descartado: tocaría @golcherx, Leo Pope y La Webazone, que no lo pidieron.
3. **Publicar con un servicio externo (p. ej. Blotato) en vez de PUBLICAR.** Descartado: el sistema ya publica y ya tiene franjas, reintentos y estados; solo falta que Sin Línea tenga un token válido.

Para la revisión, Luis eligió **«directo, sin margen»** frente a «programar con 2 horas para frenarlo».

## Decisiones de Luis

- Diseño E (publicación escrita), tras rechazar las seis maquetas anteriores (A Diario, B Noticiero, C Expediente, D Texto de Instagram, F Foto con pie).
- Foto: la de la nota, con crédito.
- Publicación: automática, directa, sin revisión.
- Nada de imágenes «más realistas» generadas con IA.

## Diseño

### Plantilla `escrita`

- `templates/escrita.html`, 1080×1350, de la familia de las demás plantillas (datos en `<script id="datos" type="application/json">`).
- Medidas de la maqueta aprobada:
  - márgenes laterales de 70 px;
  - cabecera a 86 px del borde: avatar de 92 px, nombre en Instrument Sans 700 de 36 px y usuario en 400 de 30 px gris (#6b7280);
  - titular en Instrument Sans 500, 64 px, interlineado 1.2, color #0f1419;
  - foto de 760 px de alto con radio de 28 px, recortada con `cover`;
  - crédito en 22 px gris (#8b8f96).
- El titular se ajusta como en las otras plantillas (reducir hasta un mínimo y, si no cabe, error de texto y `acortar` de Claude). Los mínimos y las líneas máximas los decide el constructor.
- **Sin foto:** el titular sube de tamaño y ocupa el centro (cabecera + titular); no se dibuja un hueco de imagen.
- `marca.plantillas` de Sin Línea pasa a `["escrita"]`. Con una sola plantilla permitida, la rotación no aplica.

### Foto de la nota

- Al crear el post, de la página del artículo se toma `og:image` (o `twitter:image` si no hay), se descarga y se guarda junto a las imágenes del post. El post registra la ruta, la URL de origen y el medio para el crédito.
- *(Decisión de Claude.)* Hoy Sin Línea solo descarga las páginas de La Estrella; de La Prensa lee solo el RSS. No se activa `descargar: true`, porque cambiaría el texto que Claude lee y la puntuación. Para la foto:
  - se descarga aparte la página de cada nota **ya elegida**, solo para leer su `og:image`;
  - si esa descarga falla (muro de pago, error), se usa la imagen del RSS (`media:content`) si existe;
  - si tampoco hay, el post sale sin foto.
- Se descarta y el post sale sin foto si:
  - cualquier señal indica IA *(decisión de Claude: se descarta ante cualquier señal positiva; la ausencia de señales no la descarta, porque eso dejaría casi todos los posts sin foto)*:
    - la URL o el nombre del archivo (`gemini`, `ai-generated`, `dall-e`, `midjourney`, `generated-image`, `chatgpt`, `firefly`…);
    - los metadatos de la imagen: IPTC `DigitalSourceType` = `trainedAlgorithmicMedia`/`compositeWithTrainedAlgorithmicMedia`, o un manifiesto C2PA que declare IA;
    - el pie o crédito de la foto en el artículo (`figcaption`, `alt`, texto junto a la imagen) que mencione «IA», «inteligencia artificial», «generada con» o «ilustración»;
  - la imagen no baja, no es JPEG/PNG/WebP o mide menos de 600 px de ancho;
  - es el logo o la imagen genérica del medio (misma imagen en varias notas, o nombre tipo `logo`/`default`).
- `ilustraciones` queda apagado para Sin Línea: ni escena ni Gemini.
- El caption conserva el crédito del medio que ya lleva hoy; si no lo tiene, añadir «Foto: <medio>».

### Publicación automática

- Opción nueva en la cuenta, p. ej. `automatico.aprobar: true` (el nombre lo decide el constructor):
  - el post recién generado (render correcto) pasa directo a `programado` en la siguiente franja libre (`siguienteFranjaLibre`);
  - lleva el mismo registro que deja una aprobación en el panel, con marca de que fue automática.
- Si el render falla, el post queda en `error` como hoy y no se publica.
- *(Decisión de Claude.)* La aprobación automática solo corre mientras la publicación está de verdad encendida (`automatico.publicar: true` y la cuenta sin pausa). Si no, los posts quedan como `borrador`, igual que hoy, y no se forma cola.
- *(Decisión de Claude.)* **Freno a la noticia vieja.** Un post aprobado automáticamente que no salió a su hora se marca `descartado` con el motivo y no se publica cuando han pasado más de 3 horas desde su hora programada. Cubre las corridas fallidas, una pausa o un token caído. Los reintentos de PUBLICAR respetan ese mismo límite. Los programados aprobados a mano (otras cuentas) siguen como hoy.
- El tope `maxBorradoresPendientes` deja de frenar la generación de una cuenta con aprobación automática, porque no hay borradores esperando. Se mantienen `maxBorradoresPorDia` y `maxPorCorrida`.
- `automatico.publicar: true` para Sin Línea, solo después de la limpieza y con la identidad de Instagram verificada.
- Con 6 franjas al día y `maxBorradoresPorDia: 12`, el constructor ajusta el cupo para no acumular una cola de días: unos 6 al día.

### Humor: la glosa de La Garza María (añadido el mismo día)

Luis pidió «un poco más de humor, imágenes satíricas o humor en algunos posts», y luego eligió el formato glosa. El sistema ya escribe glosas: una cuarteta satírica de La Garza María sobre una noticia de la cuenta (`src/lib/glosas.mjs`, `construirSystemGlosa`). Hoy están apagadas para Sin Línea y usan el diseño viejo (fondo rojo, globo amarillo, Anton, dibujo de la garza), que es justo lo que la gente ve como «IA».

- **Diseño G1** (maqueta aprobada):
  - la misma familia que `escrita`: fondo blanco y cabecera de Sin Línea (avatar con logo, «Sin Línea», «@sinlinea.pa»);
  - los cuatro versos como texto normal (Instrument Sans 500, ~54 px), uno por línea;
  - debajo, la firma en cursiva gris: «— La Garza María, comentarista del Palacio»;
  - luego la foto real de la noticia comentada (la misma de su post, con radio de 28 px);
  - al pie, en gris pequeño, «Sobre: <titular de la noticia> · Foto: <medio>»;
  - sin globo, sin dibujo de la garza, sin fondo de color;
  - si la noticia comentada no tiene foto, solo cabecera, versos, firma y «Sobre: …».
- **Cuántas** *(propuesta de Claude, Luis no la objetó)*: 2 glosas al día (`glosas.porDia: 2`), `glosas.activo: true`.
- **Publicación:** con aprobación automática, la glosa también se programa sola en una franja libre y se publica, igual que las noticias. Hoy el código dice que «ninguna glosa se programa ni se publica sola»; para cuentas con aprobación automática eso cambia. Aplican el mismo freno de las 3 horas y la misma regla de solo con la publicación encendida.
- **Reglas de contenido:** se mantienen las del prompt actual. Nunca glosa muertes, accidentes, víctimas, delitos contra personas, enfermedad, desastres ni guerra. El humor va sobre el acto público, nunca sobre el físico, la familia, la vida privada ni el origen de nadie. Sin insultos ni motes. También se mantienen la métrica y la rima que se comprueban hoy.
- **Caption:** el actual de la glosa (versos + «Sobre: …» + medio + hashtags `#Panamá #Glosa #LaGarzaMaría`).
- Los mínimos de tamaño de los versos los decide el constructor. Es preferible achicar la letra a cortar un verso; si no cabe, la glosa no se publica.

### Limpieza

- Un script o paso único marca como `descartado` todos los `programado` y `borrador` de Sin Línea anteriores a la activación, con nota del motivo. No se borra nada.

### Panel

- El panel muestra los programados automáticos con su marca; Luis puede descartar uno a mano si alcanza a verlo.
- La vista previa del panel debe saber dibujar la plantilla `escrita`, con foto y sin foto.

## Requisitos externos (los hace Luis)

- Un token válido de Instagram para @sinlinea.pa en `IG_ACCESS_TOKEN` / `IG_USER_ID`. El de septiembre nunca funcionó: «Cannot parse access token».
- Un `GH_PAT` nuevo: el actual venció el 2026-12-02 y hace fallar PUBLICAR y Métricas de las cuentas en modo Environment.
- Sin ambos, el código puede quedar listo y desplegado, pero Sin Línea no publicará.

## Lo que queda al constructor

- Nombres de campos y opciones, estructura de módulos, mínimos de ajuste del titular.
- La lista exacta de señales de «imagen de IA» y de «imagen genérica del medio».
- Cómo integrar la plantilla en la vista previa del panel.
- El orden de despliegue, cuidando que la activación (`publicar: true`) vaya después de la limpieza.
