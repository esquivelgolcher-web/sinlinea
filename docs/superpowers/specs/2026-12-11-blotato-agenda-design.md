# Sin Línea: Blotato publica cada post a su hora (agenda en Blotato)

Fecha: 2026-12-11. Aprobado por Luis («Sí, cámbialo»).

## Por qué

El 10-dic se encendió la publicación automática de Sin Línea por Blotato. Los posts salieron, pero no a su hora:
los de las 12:00, 14:30 y 17:00 (Panamá) salieron juntos a las 18:24, y el de las 19:30 no salió en 10 horas.
Causa: GitHub Actions corre los `schedule` de este repo solo 2–3 veces al día (el cron `*/30` de Publicar y el
`20 */3` de Generar se saltan casi todas sus corridas). El sistema dependía de que GitHub corriera a la hora.

## Qué cambia

1. **Agenda en Blotato.** Para una cuenta con `instagram.via = "blotato"`, un post `programado` cuya hora aún no
   llegó se manda a Blotato en cuanto el publicador lo ve, con `scheduledTime` = su hora. Blotato lo publica a la
   hora exacta. El publicador ya no tiene que estar despierto a esa hora.
2. **Correr el publicador cuando hay algo nuevo**, no solo por cron: al terminar Generar (si creó o programó algo)
   y cuando el panel cambia un post (push a `posts/**`).
3. **Generar para más horas.** Con tan pocas corridas al día, la ventana de 3,5 h deja franjas vacías. Cada cuenta
   puede fijar su ventana (`generar.ventanaHoras`); Sin Línea usa 12 h y hasta 6 piezas por corrida.

## Reglas

- Nunca un post dos veces. Una vez agendado en Blotato, el sistema no vuelve a crear otro envío del mismo post salvo
  que antes haya cancelado el agendado con éxito (DELETE 204).
- Si el operador descarta, devuelve a borrador, cambia la hora o edita el texto/imagen de un post agendado, el
  publicador cancela el agendado en Blotato y, si sigue programado, lo vuelve a agendar con lo nuevo.
- Si cancelar falla (Blotato no lo encuentra y la hora ya pasó, o error de red), no se re-agenda: el post queda
  para el operador con el motivo, y se comprueba si salió.
- Cuando pasa la hora, el publicador confirma: publicado (con su enlace), fallido (error), o, si no se puede
  saber pasado un margen, incierto para el operador. Nunca se reenvía solo.
- Posts cuya hora ya pasó y que nunca se agendaron: siguen la ruta actual (publicar ya).
- Las cuentas con la Graph API de Meta (las otras tres) no cambian.

## Fuera de alcance

- Un disparador externo fiable para Generar (cron-job.org, etc.). Si con la ventana de 12 h siguen quedando huecos,
  se verá después.
