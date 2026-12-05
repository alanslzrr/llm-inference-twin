# Cambio autorizado de perfil · CP-10

Este bloque cierra el ciclo del gemelo: una recomendación de CP-09, o la elección directa del operador, se convierte en un cambio real del motor mientras un experimento reproduce su carga, y la medición posterior vuelve al gemelo para contrastarla con lo previsto. La confirmación es la misma en Servicio y en Gemelo, y el cambio queda registrado con su actor, sus fases y su resultado.

## Cómo se autoriza

El cambio solo tiene sentido sobre un servicio que está atendiendo carga, así que se admite mientras un experimento está en reproducción y su perfil efectivo está verificado. Al confirmar, el backend vuelve a comprobarlo todo: que el experimento sigue reproduciendo y no se está deteniendo, que el perfil pedido es distinto del efectivo y, si el cambio procede de un escenario, que ese escenario sigue vigente y recomienda exactamente ese cambio desde el perfil actual. Una recomendación calculada con otra referencia o para otro perfil de partida se rechaza en lugar de aplicarse.

Solo puede haber un cambio pendiente. La solicitud lleva una clave idempotente que se conserva en el navegador si la respuesta se pierde, de modo que reintentar devuelve el mismo cambio; otra orden mientras hay uno en curso recibe un 409. Cada rechazo queda en la actividad con el operador que lo pidió.

## Cómo se aplica

El cambio de perfil exige reiniciar el motor, porque `max_num_seqs` es un parámetro de arranque. Para no mezclar la transición con la medición, el replay detiene las nuevas llegadas en el siguiente envío programado y espera a que terminen las peticiones ya enviadas. Ese drenaje tiene un límite de 90 s: el peor caso medido en la campaña de CP-08 fue de 56 s con el perfil concurrente. Si se supera, el cambio se cancela, el motor sigue con el perfil anterior y las peticiones activas terminan con normalidad.

Con la cola vacía, el trabajador comprueba en el propio motor que no queda nada en ejecución ni en espera, cierra sus contadores, lo detiene, verifica que el puerto queda libre y lo arranca con el nuevo perfil. La configuración aplicada se da por buena solo cuando la identidad del modelo coincide y los argumentos que el motor declara al arrancar contienen el `max_num_seqs`, el lote y el contexto esperados. Después se calienta y la carga se reanuda. El resto del calendario se desplaza lo que ha durado la pausa, de manera que las llegadas conservan su separación y el reinicio no aparece como cola acumulada. Si el arranque, la verificación o el calentamiento fallan, las llegadas siguen detenidas, el experimento termina como fallido y el motor se libera.

```mermaid
stateDiagram-v2
    [*] --> accepted: confirmación revalidada
    accepted --> draining: llegadas en pausa
    draining --> cancelled: drenaje agotado o experimento detenido
    draining --> restarting: cola vacía en cliente y motor
    restarting --> verifying: motor nuevo responde
    verifying --> warming: identidad y argumentos coinciden
    warming --> completed: calentado; se reanuda la carga
    restarting --> failed: arranque fallido
    verifying --> failed: configuración distinta
    accepted --> interrupted: trabajador ausente
    draining --> interrupted: trabajador ausente
```

Cada pausa abre un segmento nuevo en la ejecución. Las ventanas de medición empiezan de nuevo al reanudar, y la ventana que corta la pausa queda marcada como `cut_by_pause` y nunca se evalúa. Los contadores del motor se comprueban por separado para cada proceso, porque se reinician con él. Si el coordinador se cae, el trabajador conserva la reserva y sigue; si el que desaparece es el trabajador, la reconciliación marca el cambio como interrumpido antes de admitir otra orden. Un experimento con cambio de perfil no se usa como carga registrada para escenarios, porque sus ventanas mezclan dos perfiles.

## Cómo se evalúa

Cuando el experimento termina, el cambio enlaza su evaluación. El gemelo toma la primera ventana completa tras reanudar, con sus llegadas planificadas y la cola vacía, que es el estado real en ese momento, y predice ambos perfiles: el aplicado, para contrastarlo con lo observado, y el anterior, como estimación de qué habría pasado sin cambiar. La transición se mide aparte: tiempo sin admitir llegadas, peticiones en curso al pausar y llegadas desplazadas. Si la ventana no es completa, sale del dominio o el ritmo no es el calibrado, la evaluación queda como no evaluable con su motivo.

## Resultados del cambio real

El recorrido completo se repitió dos veces desde la interfaz. En cada ejecución se inició la carga de ajuste media con el perfil serial, se calculó en Gemelo el escenario de +40 % durante cinco minutos sobre una carga registrada, que recomienda pasar a concurrente, y se confirmó el cambio hacia los 300 s de reproducción:

| Ejecución | Pausa | Reinicio | En curso / desplazadas | Envíos en la ventana | P95 previsto concurrente | P95 observado | Error | P95 previsto sin cambiar |
|---|---|---|---|---|---|---|---|---|
| 1 | 52,3 s | 44,8 s | 3 / 12 | 149 | 10,20 s | 10,20 s | 0,05 % | 13,63 s |
| 2 | 51,5 s | 45,5 s | 2 / 13 | 150 | 10,20 s | 10,19 s | 0,15 % | 13,63 s |

En las dos ejecuciones el motor declaró `max_num_seqs` 4 tras el reinicio, los contadores de ambos procesos coincidieron con las 307 peticiones enviadas y el replay se validó con un retraso de envío P95 de 2,4 ms. La predicción del perfil aplicado acertó la ventana posterior con un error muy por debajo del 15 % admitido y el rendimiento coincidió exactamente. Según el gemelo, seguir con el perfil serial habría dejado el P95 en 13,63 s, un 34 % por encima. El precio del cambio fueron unos 52 s sin admitir llegadas, casi todo el arranque del motor; el drenaje tardó unos 5 s. La carga de ajuste participó en la selección de la referencia, así que la evaluación independiente queda para el test final de CP-11.

## Comprobación

```sh
uv run --locked pytest -q backend/tests/test_profile_changes.py backend/tests/test_replay.py
pnpm --dir web exec playwright test -c playwright.native.config.ts tests/profile-change.native.ts
```

La prueba nativa necesita la aplicación levantada, reproduce una carga de 1200 s y tarda unos 22 minutos.
