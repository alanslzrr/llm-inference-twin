# Replay y medición

**CP-05 validado el 11 de noviembre de 2026.** El reproductor, las mediciones y sus límites se comprobaron con la aplicación levantada. El coordinador persistente y la integración web siguen pendientes.

## Carga revisada y autorización local

La carga `calibration-smoke` conserva 82 de las 132 filas originales. Las otras 50 (37,88 %) superan `input + output <= 2048`; se comprobó cada exclusión y su hash. No se recortan tokens ni se comprimen los huecos temporales. El ensayo representa ese subconjunto, con 63 860 tokens de entrada y 3478 de salida, no el conjunto Azure completo.

La instrucción de continuar CP-05 incluye los ensayos de validación. La aceptación local se registra mediante `--accept-exclusions-sha256`, que debe coincidir con el archivo revisado. El manifiesto preparado original permanece intacto; cada ejecución conserva su hash y el de las exclusiones aceptadas. Esto no atribuye una sesión ni una confirmación web al operador. El acceso y las operaciones persistentes de la aplicación se integrarán en CP-06.

Solo se admiten cargas de la partición de calibración. Ajuste y test continúan reservados. Cambiar un archivo preparado sin su hash, alterar offsets o contexto, omitir la aceptación o utilizar otro modelo seleccionado provoca un rechazo antes de enviar peticiones.

## Programación abierta

Se generan los prompts antes de iniciar el reloj del ensayo. El tokenizer fijado comprueba que los IDs del rango `[1000, 10000)` existen y no son especiales; la semilla y `source_row` determinan cada prompt. Se guardan el conjunto de IDs, los prompts y sus hashes. La misma fila mantiene su contenido entre repeticiones.

El reloj monotónico fija todas las fechas de envío desde un origen común. La hora UTC permite correlacionar procesos, pero no programa las esperas. El tiempo cero sigue siendo el inicio del intervalo original, incluido su silencio inicial. Una repetición acelerada divide los offsets por el multiplicador registrado y conserva el manifiesto padre.

Cada petición se lanza al llegar su hora, sin esperar la respuesta anterior. No hay semáforo que suavice la carga. El pool HTTP permite más conexiones que el máximo de peticiones activas y no hay reintentos. Si se alcanza el límite de admisión, las peticiones restantes quedan `not_sent` y el ensayo es inválido; no se posponen para aparentar una reproducción correcta. Una pausa del planificador tampoco provoca una ráfaga de recuperación.

El [protocolo fijado](../../config/replay-protocol.json) utiliza:

- Máximo de 32 peticiones cliente activas; las 82 peticiones iniciales no se confunden con 82 conexiones simultáneas.
- Deadline absoluto de 180 segundos por petición, además de timeouts de conexión/pool.
- P95 de retraso de emisión como máximo 20 ms y máximo individual 100 ms. Se fijaron antes del ensayo.
- Ventanas de 300 segundos y mínimo de 100 solicitudes para evaluación.
- Guard del host: incremento de swap máximo 1536 MiB y porcentaje libre mínimo 10 %, iguales al piloto.

Las tolerancias validan el envío desde esta aplicación. `sent_ns` se toma inmediatamente antes de invocar el streaming HTTP; no es un timestamp del paquete en la interfaz de red. El tiempo de serialización, conexión y transporte entra en el TTFT cliente. No se presenta este instrumento como una captura de red.

## Streaming y eventos por petición

`/v1/completions` recibe IDs, `add_special_tokens=false`, `max_tokens` exacto, `ignore_eos=true`, `temperature=0`, `n=1` y streaming con uso final. El motor conserva `generation-config=vllm` y prefix caching desactivado. El perfil se arranca desde la configuración seleccionada; el ejecutor rechaza cambios en sus hashes de runtime o configuración.

El primer fragmento de texto no vacío fija TTFT. Eventos de metadatos y fragmentos vacíos no lo fijan; un espacio generado sí es texto. Se exige terminación SSE correcta, `[DONE]`, motivo final satisfactorio y uso final exactamente igual a los tokens solicitados. No se estiman tokens contando caracteres.

Los registros conservan fila y timestamp originales, tokens esperados y observados, tiempos programado/enviado/primera salida/final, UTC y reloj monotónico, retraso de emisión, TTFT, duración, estado, motivo y hash de salida. Un timeout puede conservar un TTFT observado y carecer de uso final: sigue siendo un fallo. Las interrupciones diferencian peticiones canceladas de las nunca emitidas.

Los estados terminales de estos artefactos CLI son `completed`, `failed`, `timeout`, `incomplete`, `cancelled` y `not_sent`. No se han añadido rutas ni cambiado los contratos HTTP planificados de la aplicación; CP-06 incorporará la persistencia y su correspondencia con esos contratos.

## Agregación sin ocultar fallos

La cohorte de TTFT contiene peticiones **enviadas** en `[t, t+300)`, aunque terminen después. El P95 usa rango más próximo y se calcula sobre peticiones, sin promediar percentiles. Si hay fallos, datos pendientes o primera salida ausente, se conserva el percentil observado separado y la ventana no se declara evaluable.

El rendimiento cuenta solicitudes completas cuya **finalización** cae dentro de la ventana, divididas por 300 segundos. Una petición enviada en una ventana puede contribuir al rendimiento de la siguiente. Los tokens de salida/s siguen esa misma población de finalizaciones. La fracción con primera salida antes de 800 ms usa todas las solicitudes enviadas como denominador, incluidos los fallos sin salida.

Una ventana abierta o con peticiones pendientes es provisional. Una cola drenada no convierte los últimos 200 segundos de un ensayo de 500 en una ventana completa de 300: se conserva la tasa parcial con su duración observada. Un tamaño de muestra insuficiente también impide evaluar la ventana. Por ello un replay puede ser fiel y no aportar todavía ventanas aptas para calibración o comprobación del SLO.

## Contraste con el motor

El ejecutor comprueba web, Python y Prometheus; arranca únicamente su propio grupo de procesos de inferencia, calienta el modelo y verifica cola vacía antes de medir. Captura métricas antes y después, cruza contadores de solicitudes y tokens con los eventos cliente y conserva TTFT servidor por separado. El histograma del servidor no reemplaza el TTFT cliente: sus puntos de inicio y el transporte incluido difieren.

Se comprueba drenaje real mediante peticiones ejecutándose/esperando; un timeout cliente no lo demuestra. Si no se verifica el motor, los contadores o la protección de recursos, el resultado se marca fallido/inválido y no habilita ventanas para calibración. Al terminar se detiene el grupo propio y se comprueba que el puerto quede libre.

## Reproducción

Con la aplicación levantada en otra terminal:

```sh
python3 scripts/stack.py
```

Ejecutar cada ensayo en un directorio nuevo:

```sh
uv run --locked python scripts/replay_experiment.py \
  --output .local/evidence/cp05/serial-low-01 \
  --accept-exclusions-sha256 6c595771bf7e4f9ff864f93608c3345ae12daaba3e64428ab8637109d825ff6b
```

`--speed-multiplier 4` conserva filas/tokens y aumenta cuatro veces el ritmo, dejando constancia de esa transformación. El hash mostrado corresponde únicamente a las exclusiones revisadas de esta carga. Otros datos requieren revisar su propia selección.

Los registros quedan fuera de Git: `run.json`, `events.jsonl`, prompts, IDs del tokenizer, métricas, recursos y logs. Las ejecuciones conservan una copia/hash del código usado para interpretar sus resultados. No se sobreescribe un ensayo previo.

## Validación del instrumento

Las 95 pruebas de Python pasan, 29 de ellas añadidas para el replay. Cubren límites de ventana con respuestas que cruzan su frontera, percentiles conocidos, peticiones pendientes o censuradas, muestras pequeñas, streaming sin uso o sin terminación, errores HTTP, timeout después de primera salida, cancelación, rechazo de límites no finitos y bloqueo deliberado del planificador. Una prueba de concurrencia exige que las siguientes peticiones se envíen antes de liberar las respuestas anteriores.

Ruff, formato de `backend/` y `scripts/`, el lock de dependencias y el contrato OpenAPI pasan. Un intento CLI con un hash de exclusiones incorrecto se rechazó antes de crear la ejecución o arrancar inferencia. HTTPX 0.28.1 pasa a dependencia de runtime; no se cambió su versión ni se descargaron nuevos modelos.

La auditoría independiente recalcula offsets, retrasos, TTFT, longitudes, hashes de prompts y asignación a ventanas; compara los registros terminales con el resumen y lee los contadores brutos antes/después. También comprueba que los tres manifiestos preparados de CP-04 y sus artefactos permanecen intactos. Los prompts son idénticos entre ensayos: solo cambia el ritmo. Las evidencias locales están en `.local/evidence/cp05/`.


## Resultados observados

Los [resultados estructurados](resultados/replay-results.json) conservan métricas, estados, configuración y hashes de los artefactos. Los tres ensayos utilizaron Qwen3 8B 4bit y el perfil serial de una secuencia, con el resto de la aplicación funcionando.

| Ensayo | Escala efectiva / duración planificada | Completadas | P95 / máximo retraso de emisión | P95 TTFT observado | Resultado |
|---|---|---:|---:|---:|---|
| `serial-low-01` | 0,01 / 500 s | 82/82 | 2,41 / 3,67 ms | 10,46 s | Replay válido |
| `serial-medium-01` | 0,02 / 250 s | 82/82 | 4,63 / 10,17 ms | 20,93 s | Replay válido |
| `serial-pressure-01` | 0,04 / 125 s | 77/82 | 2,18 / 2,33 ms | 82,51 s sobre 77 enviadas | Inválido: límite de 32 activas; 5 sin enviar |

Los dos ensayos válidos completaron exactamente 63 860 tokens de entrada y 3478 de salida. El ensayo de presión completó 60 301 y 3129, respectivamente: sus contadores coinciden con las 77 peticiones enviadas, pero no con la carga íntegra prevista. Conserva ambos motivos de invalidez, admisión incompleta y verificación de la carga total fallida. No se interpreta su latencia como la del replay completo.

El máximo de peticiones cliente activas fue 5, 10 y 32; la cola observada del motor llegó a 4, 9 y 30. En la carga intermedia las respuestas terminaron a los 259,92 segundos; en presión, a los 198,01. Esas duraciones incluyen resolver las solicitudes enviadas después de terminar o detener las admisiones. En los tres casos se verificó drenaje, aplicación saludable, captura de Prometheus y liberación del puerto. El mayor crecimiento de swap fue 916,5 MiB, por debajo de 1536; no se activó la guardia de memoria.

El TTFT medio cliente/servidor fue 4629,43/4622,70 ms en baja carga, 8246,38/8239,79 ms en intermedia y 36374,02/36370,57 ms en presión. Las diferencias son observables y se conserva la definición de cada medición. El histograma del motor no sustituye los percentiles por petición del cliente.

La carga base produjo una ventana completa con 52 envíos y 52 finalizaciones (0,1733 solicitudes/s), seguida de una ventana parcial con 30. Intermedia y presión terminan antes de los 300 segundos. Ninguna ventana alcanza 100 envíos ni habilita calibración. El objetivo de 800 ms no se cumple en los percentiles observados; estos ensayos tampoco validan capacidad sostenida, calidad semántica, predicción ni utilidad de cambiar de perfil.

La primera ejecución conserva una copia local del código anterior a los refuerzos de cancelación y validación de parámetros. Los otros dos ensayos registran automáticamente sus copias y hashes. Esta diferencia queda documentada; no se presenta como una repetición exacta de la misma revisión de código.

El siguiente checkpoint es CP-06: persistencia y coordinación de experimentos, autorización desde la aplicación, interrupción y recuperación. El tamaño de campaña y la calibración permanecen pendientes de CP-08.
