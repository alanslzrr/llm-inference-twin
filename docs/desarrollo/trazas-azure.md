# Preparación de las trazas de Azure

**CP-04 validado · 11 de noviembre de 2026.** Conversation está descargado, inspeccionado por completo y preparado en tres cargas reproducibles. No se ha enviado ninguna petición de inferencia. El siguiente checkpoint implementará y verificará el replay.

## Fuente y atribución

Utilizo [Azure LLM inference trace 2024](https://github.com/Azure/AzurePublicDataset/blob/829aa9b8d1eb47554f215c7702b3c53e95ff857b/AzureLLMInferenceDataset2024.md), variante **Conversation**, publicada por Azure. El CSV observado abarca del **12 al 18 de mayo de 2024**, con límites de selección `[2024-05-12T00:00:00Z, 2024-05-19T00:00:00Z)`. La introducción del conjunto menciona una recogida más amplia; uso las fechas verificadas del archivo concreto.

[CC BY 4.0](https://github.com/Azure/AzurePublicDataset/blob/829aa9b8d1eb47554f215c7702b3c53e95ff857b/LICENSE). Atribución: Jovan Stojkovic, Chaojie Zhang, Íñigo Goiri, Josep Torrellas y Esha Choukse, *[DynamoLLM: Designing LLM Inference Clusters for Performance and Energy Efficiency](https://arxiv.org/abs/2408.00741)*, HPCA 2025.

El [manifiesto de fuente](../../config/azure-trace-source.json) fija URL, identificador del asset, tamaño y SHA-256 publicado por GitHub. La revisión Git identifica la descripción y la licencia; el CSV se identifica por su propio hash:

```text
AzureLLMInferenceTrace_conv_1week.csv
1135195393 bytes
sha256:a0cc9b969a9bbf0fd811802cbf4323edd3a209ace791e3799ad4f9207f213941
```

Los tres archivos pasan tamaño y hash antes de preparar cargas. La URL de una release puede cambiar de contenido: el pin debe rechazarlo, sin adoptar automáticamente una nueva versión. Los originales, la licencia y el registro local de descarga están en `data/raw/azure-conversation-2024/`, fuera de Git.

## Inspección completa y población de estudio

Se validaron **27 303 999 filas**: encabezado exacto, timestamps explícitos UTC, orden no decreciente y longitudes enteras no negativas. Se conservan los empates en el orden del archivo. `source_row` empieza en 1 para la primera fila de datos; el encabezado no cuenta.

El contexto probado de Qwen3 es 2048. Admito solo pares con entrada y salida positivas y `ContextTokens + GeneratedTokens <= 2048`. Los tamaños no se recortan ni se sustituyen. Las longitudes cero tienen motivos de exclusión propios; no aparecieron en este snapshot. Todas las exclusiones observadas fueron por contexto.

| Población | Peticiones | Llegadas/s | Entrada media | Salida media | Máximo en 1 s |
|---|---:|---:|---:|---:|---:|
| Original | 27 303 999 | 45,146 | 1631,58 tokens | 105,51 tokens | 176 |
| Compatible | 17 917 793 | 29,626 | 729,47 tokens | 46,55 tokens | 118 |
| Excluida | 9 386 206 | 15,520 | 3353,66 tokens | 218,07 tokens | 92 |

La exclusión del **34,3767 %** modifica tanto las longitudes como la llegada ofrecida. El P95 del número de llegadas por segundo pasa de 71 a 48. Por ello, la población inicial de estudio será **el subconjunto Conversation compatible con contexto 2048**, con las exclusiones visibles. No se extrapolarán sus resultados al conjunto completo ni a las peticiones largas. Ampliar el contexto requiere volver a probar memoria y perfiles; no se considera validado por preparar estas trazas.

Los histogramas de longitudes, medias, máximos, empates y conteos en buckets de 1 y 300 segundos están en el [resumen versionado](resultados/azure-trace-results.json), por población y partición. Los buckets incluyen los vacíos y se anclan al comienzo del intervalo; un último bucket parcial conserva su conteo, sin presentarlo como una ventana completa. Estos percentiles describen **llegadas**, no TTFT ni rendimiento del servidor.

## Separación temporal y cargas iniciales

El [plan](../../config/azure-trace-plan.json) divide el periodo en bloques contiguos, sin solapamientos:

| Uso reservado | Intervalo UTC, fin exclusivo | Peticiones originales | Compatibles |
|---|---|---:|---:|
| Calibración | 12/05 00:00 → 16/05 00:00 | 16 274 273 | 10 617 053 |
| Ajuste | 16/05 00:00 → 17/05 00:00 | 4 449 089 | 2 967 571 |
| Test | 17/05 00:00 → 19/05 00:00 | 6 580 637 | 4 333 169 |

Para comprobar el futuro replay preparé los **primeros cinco segundos** de cada partición. La regla se fijó antes de completar la inspección, sin seleccionar por latencias locales. Con `time_scale=0.01`, cada intervalo dura **500 segundos**. La semilla 17 queda registrada para generar después el contenido sintético; la preparación no muestrea ni mezcla filas aleatoriamente.

| Carga | Originales | Compatibles | Excluidas | Llegadas compatibles/s | Tokens de salida solicitados/s |
|---|---:|---:|---:|---:|---:|
| `calibration-smoke` | 132 | 82 | 50 | 0,164 | 6,956 |
| `tuning-smoke` | 202 | 139 | 63 | 0,278 | 12,448 |
| `test-smoke` | 192 | 116 | 76 | 0,232 | 12,150 |

Las tasas de tokens son **demanda prevista en el archivo preparado**, no throughput medido. La escala es una propuesta conservadora para comenzar; CP-05 comprobará su reproducción real. Estos segmentos breves y nocturnos no representan todos los regímenes de carga ni constituyen la campaña final de calibración. Tampoco garantizan 100 peticiones por ventana de 300 segundos. CP-08 seleccionará una campaña suficiente dentro de las particiones reservadas.

CP-05 empezará por `calibration-smoke`. Ajuste y test quedan reservados para su función posterior; preparar sus datos y describir su carga no equivale a ejecutarlos ni a utilizarlos para ajustar el predictor.

## Transformación y artefactos

Uso `timestamp_0 = interval_start` y calculo `scheduled_offset_ns = (timestamp_i − interval_start) / time_scale` en nanosegundos, con redondeo al entero más cercano y empate hacia arriba. Así se conserva el silencio inicial y los huecos dejados por filas excluidas. No se cambia el orden ni se reúnen peticiones para rellenarlos. El futuro reproductor añadirá estos offsets a su reloj monotónico de inicio.

Cada carga contiene:

- `requests.jsonl`: fila de origen, timestamp original, tiempo UTC en microsegundos, pareja original de tokens y offset programado.
- `exclusions.jsonl`: los mismos campos y el motivo de exclusión.
- `manifest.json`: origen/hash, intervalo, escala, semilla, contexto, hash del modelo seleccionado, límites, resúmenes y hashes de ambos JSONL.

Los límites de preparación son **1000 peticiones compatibles por carga** y **1800 segundos transformados**. No son límites de concurrencia ni demuestran capacidad del motor. Se rechazan factores no finitos o no positivos, duraciones fuera de límites, intervalos vacíos, cargas solapadas, particiones incorrectas y cargas sin peticiones compatibles. La salida se publica al terminar la validación completa; un fallo no deja un resultado aparentemente válido y un directorio existente no se sobrescribe.

Los manifiestos conservan `state=prepared`, `inference_executed=false` y `exclusions_confirmed=false`. **Antes del ensayo debe revisarse y confirmarse la exclusión de la carga concreta.** CP-04 prepara esa revisión; la autorización y el rechazo de ejecuciones no confirmadas deben incorporarse en el replay/coordinador. No existe todavía una acción web para estas operaciones.

## Reproducción y comprobaciones

```sh
python3 scripts/download_trace.py
uv run --locked python scripts/prepare_traces.py \
  --output data/prepared/azure-conversation-cp04-v1
uv run --locked pytest -q
```

Usar otro directorio para repetir la preparación. No hacen falta dependencias nuevas ni levantar el motor. El CSV se procesa por filas en Python; solo se mantienen contadores, histogramas y el bucket actual, sin cargar millones de registros en memoria o enviarlos al navegador. Durante el recorrido completo se observó aproximadamente 24 MB de RSS para Python; es una muestra, no una medición del pico.

**Validación realizada:** 66 pruebas pasan, incluyendo 33 nuevas de descarga, datos, planes y preparación; Ruff/formato y coincidencia OpenAPI pasan. Los tests comprueban reproducción idéntica de artefactos, fronteras temporales/contexto, conservación de empates y huecos, fuentes corruptas y rollback tras errores tardíos.

Una segunda lectura independiente de las 27 303 999 filas contrastó recuentos y sumas de tokens, particiones, picos/P95 en 1 y 300 segundos, las 526 filas seleccionadas y sus offsets con aritmética racional. Coincidió con el preparador. El resumen local y el versionado tienen el mismo SHA-256: `e9b134de114f30e5e363ef0b261b5f71f6d04ccd1353390ea6049c6aa76348d2`. Auditoría y logs locales: `.local/evidence/cp04/`.
