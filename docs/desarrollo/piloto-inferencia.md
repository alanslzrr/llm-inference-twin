# Piloto de inferencia

**Estado: CP-03 validado. Modelo seleccionado: Qwen3 8B 4bit; perfiles de piloto de una y cuatro secuencias.** Los tres snapshots están descargados y verificados. Qwen3 8B y Qwen3.5 9B completaron ambos perfiles; GPT-OSS no superó la admisión por memoria con la aplicación levantada.

## Preparación reproducible

El motor usa Python 3.12.5 nativo de Apple Silicon en `.local/venvs/inference`. `config/inference.in` identifica las ruedas de vLLM 0.29.0+cpu y vLLM-Metal 0.29.0 mediante URL y SHA-256; `config/inference.lock` fija sus dependencias transitivas. MLX-LM procede de una revisión Git exigida por el plugin, registrada en el lock.

```sh
python3 scripts/setup_inference.py
python3 scripts/download_models.py
```

El instalador comprueba macOS/arquitectura, dependencias, disponibilidad de Metal y selección del plugin. `--refresh-lock` vuelve a resolver dependencias y requiere revisar el resultado. El entorno del backend permanece separado.

`config/model-candidates.json` registra repositorio público, revisión, cuantización, tamaño y SHA-256 publicado de cada archivo de pesos. Los archivos pequeños también reciben un SHA-256 local en `models/<candidato>/download-manifest.json`. Las descargas grandes admiten reanudación por fragmentos y se verifican completas antes de usar el modelo. Los archivos se procesan de uno en uno, con hasta ocho conexiones por archivo. Cada conexión tiene 15 segundos para establecerse; una transferencia por debajo de 1 KiB/s durante 60 segundos se cancela y reintenta hasta tres veces. Un fallo definitivo cancela los fragmentos aún pendientes. Los fragmentos completos se conservan para reanudar. Los pesos, temporales y manifiestos locales quedan fuera de Git.

| Candidato | Repositorio MLX | Revisión | Descarga |
|---|---|---|---:|
| Qwen3 8B | `mlx-community/Qwen3-8B-4bit` | `545dc4251c05440727734bcd94334791f6ab0192` | 4,62 GB |
| Qwen3.5 9B | `mlx-community/Qwen3.5-9B-4bit` | `8b2b98c00a6b4d291155e4890773ca8f769aee53` | 5,98 GB |
| GPT-OSS 20B | `mlx-community/gpt-oss-20b-MXFP4-Q8` | `773a7da77e569019bb0fd17a554b263738d669a3` | 12,10 GB |

## Compatibilidad comprobada

La primera resolución instaló Transformers 5.22.2 y Hugging Face Hub 2.4.0. Durante el registro de Metal, una sonda de `gemma4_assistant` lanzó `StrictDataclassClassValidationError` (`hidden_size_per_layer_input must be 0, got 256`); vLLM continuó seleccionando CPU. Por eso no basta con comprobar que el plugin está instalado o que el comando arranca.

Se fijó Transformers **5.14.0**, compatible con los mínimos de MLX-VLM/Audio. El lock resultante utiliza Hugging Face Hub **1.33.0** y tokenizers **0.22.2**. `uv pip check` pasa y el registro activa `vllm_metal.platform.MetalPlatform` en el Apple M4 Pro. `scripts/native_engine.py` rechaza el arranque si falta Metal o se selecciona otra plataforma. La corrección quedó fijada en dependencias reproducibles.

## Protocolo inicial

`config/inference-pilot.json` fija el protocolo antes de medir. La revisión actual es `cp03-v4`; cada ensayo conserva una copia completa de su protocolo. La aplicación debe estar levantada con `python3 scripts/stack.py`. El piloto verifica web, Python y Prometheus antes y después del ensayo, arranca un único motor en `127.0.0.1:8000` y detiene exclusivamente su grupo de procesos al terminar.

```sh
uv run --locked python scripts/pilot_inference.py qwen3-8b \
  --profile serial --output .local/evidence/cp03/qwen3-8b-serial-01
uv run --locked python scripts/pilot_inference.py qwen3-8b \
  --profile concurrent --output .local/evidence/cp03/qwen3-8b-concurrent-01
```

Cada directorio de salida debe ser nuevo: se conservan los intentos fallidos. `engine.log` contiene el arranque y configuración; `result.json`, las peticiones, uso, latencias y errores; `resources.json`, muestras de memoria, procesos y cola; `metrics-before.txt` y `metrics-after.txt`, las señales realmente expuestas.

- Contexto 2048, lote de prefill de hasta 512 tokens y perfiles iniciales con `max_num_seqs` 1 y 4. Prefix caching desactivado, backend paged explícito y generación base de vLLM.
- Presupuesto de memoria actual por candidato: 0,32 para Qwen3, 0,4 para Qwen3.5 y 0,72 para GPT-OSS (intento anterior a 0,8 conservado). Permanece fijo entre sus dos perfiles. Las arquitecturas y presupuestos difieren entre modelos; esta comparación exploratoria no aísla el efecto causal de la arquitectura.
- Dos calentamientos; seis peticiones secuenciales por longitud de entrada (128 y 512 tokens), con 32 tokens de salida. Una ráfaga de ocho peticiones de 128/64 tokens comprueba admisión y espera bajo concurrencia.
- `/v1/completions` recibe IDs sintéticos variados con semilla17 e índice de petición reproducibles (rango1000–9999), `add_special_tokens=false`, `temperature=0`, `n=1`, `ignore_eos=true`. Se exige streaming completo y uso final exactamente igual a las longitudes solicitadas.
- TTFT se mide desde el envío HTTP hasta el primer fragmento generado no vacío. Los metadatos SSE no cuentan. Las tareas de chat registran por separado razonamiento y primer contenido; desactivan thinking cuando la plantilla lo admite y permiten EOS.
- Cuatro tareas breves revisan extracción JSON, cálculo, comprensión y Python. Se guardan respuestas completas y criterios esperados para revisión; no representan una evaluación general de calidad.
- Sondeos de contexto excesivo y `min_tokens` comprueban rechazo explícito. Los contadores de ejecución/espera deben demostrar el efecto del límite de secuencias.
- Se registra swap previo: el Mac ya utiliza swap antes del motor. El ensayo se detiene si crece más de 1536 MiB desde su base o la memoria libre indicada por `memory_pressure -Q` cae por debajo del 10 %. Son límites operativos del piloto, no un diagnóstico del sistema.

El P95 usa rango más próximo. Las tasas dividen completadas y tokens generados por la duración completa del lote. Estas muestras son pequeñas y no validan ventanas de cinco minutos, capacidad sostenida ni el SLO de 800 ms. CP-08 calibrará el dominio experimental y fijará los perfiles definitivos.

## Resultados · 11 de noviembre de 2026

MacBook Pro M4 Pro (`Mac16,7`), 24 GiB de memoria unificada y CPU de 14 núcleos (10 de rendimiento y 4 de eficiencia), macOS 27.2.1. Web, Python y Prometheus permanecen activos durante cada ensayo. Las descargas de pesos se separan de las mediciones.

### Qwen3 8B

El primer intento, con fracción de memoria 0,4, se detuvo durante el calentamiento: el swap pasó de 1765,25 a 4118,88 MiB. Todavía no había servido peticiones. El motor había reservado 4,61 GB para pesos y 2,38 GB para caché. Se conserva el fallo y se redujo la fracción a 0,32, sin elevar el umbral del guard. La revisión v2 también comprueba memoria cada segundo sin depender de un endpoint que aún no está listo.

La comparación siguiente usa `qwen3-8b-serial-03` y `qwen3-8b-concurrent-01`, ambos con scrape de inferencia activo, contexto 2048 y el mismo protocolo. Cada fila de baja carga contiene seis peticiones; la ráfaga contiene ocho.

| Medida | Una secuencia | Cuatro secuencias |
|---|---:|---:|
| Arranque hasta `/health` | 48,33 s | 45,96 s |
| P95 TTFT, entrada 128 / salida 32 | 704 ms | 1002 ms |
| P95 TTFT, entrada 512 / salida 32 | 2210 ms | 2633 ms |
| P95 TTFT, ráfaga 128 / 64 | 18 787 ms | 8952 ms |
| Salida agregada en ráfaga | 24,84 tokens/s | 39,75 tokens/s |
| Completadas en ráfaga | 0,388/s | 0,621/s |
| Máximo de peticiones ejecutándose / esperando | 1 / 7 | 4 / 4 |
| Errores en las 20 peticiones de rendimiento | 0 | 0 |
| Incremento de swap durante el ensayo | 0 MiB | 0 MiB |
| Mínimo de memoria libre indicado por el sistema | 27 % | 26 % |

La concurrencia tiene un efecto observable: reduce la espera de la ráfaga y aumenta su rendimiento. Este piloto también registra peores latencias a baja carga con cuatro secuencias. Hay pocas muestras, un orden fijo de ensayos y actividad de otras aplicaciones del Mac; estos valores no estiman un beneficio estable ni validan el SLO. El objetivo de 800 ms no se cumple en todas las longitudes estudiadas.

En el ensayo serial se revisaron cuatro respuestas sin thinking: extracción JSON y comprensión correctas; aritmética incorrecta (160 tokens/s en lugar de 120); función de percentil incompleta porque no ordena la entrada. Resultado exploratorio: **2/4**. Los dos ensayos seriales completados dieron las mismas respuestas. Esta muestra no mide la calidad general del modelo ni su modo con razonamiento.

Se verificaron streaming y uso final, contexto excesivo rechazado con HTTP400, `min_tokens` rechazado explícitamente con HTTP400, backend paged y liberación del puerto tras la parada. En el ensayo `serial-02`, los contadores coincidieron con los registros: 26 peticiones completadas, 5384 tokens de entrada y 1771 de salida. No hubo preempciones ni aciertos de prefix cache. Prometheus informa el target `twin-inference` como `up` mientras el motor está activo; queda `down` cuando se detiene entre ensayos.

Las evidencias locales están en `.local/evidence/cp03/`: un directorio por intento, sin sobrescribir los fallidos. La selección utiliza los resultados y las limitaciones de los tres candidatos. Los rechazos de admisión no se convierten en latencias ni en puntuaciones de calidad.

### Qwen3.5 9B

El snapshot completo pasó sus hashes. Se comprobó el backend híbrido con 8 capas SDPA y 24 GDN. El primer intento (`serial-01`, fracción 0,5) reservó 2,85 GB de caché y el guard lo detuvo: swap de 3826,06 a 5436,44 MiB antes de readiness. La revisión v3 reduce su fracción a 0,4 y conserva la carga y las demás opciones.

| Medida | Una secuencia (`serial-02`) | Cuatro secuencias (`concurrent-01`) |
|---|---:|---:|
| Arranque hasta `/health` | 64,87 s | 52,21 s |
| P95 TTFT, entrada 128 / salida 32 | 1184 ms | 943 ms |
| P95 TTFT, entrada 512 / salida 32 | 3888 ms | 3840 ms |
| P95 TTFT, ráfaga 128 / 64 | 20 187 ms | 8661 ms |
| Salida agregada en ráfaga | 22,85 tokens/s | 41,20 tokens/s |
| Completadas en ráfaga | 0,357/s | 0,644/s |
| Máximo ejecutándose / esperando | 1 / 7 | 4 / 4 |
| Errores en las 20 peticiones de rendimiento | 0 | 0 |
| Máximo incremento de swap muestreado | 1529,75 MiB | 1523,81 MiB |
| Mínimo de memoria libre indicado por el sistema | 23 % | 26 % |

Ambos perfiles completaron el ensayo y liberaron el puerto. El crecimiento de swap quedó muy cerca del límite de 1536 MiB: son perfiles operables en esta carga, con poco margen de memoria en el estado observado del Mac. La comparación mantiene las limitaciones de tamaño de muestra y actividad del host indicadas para Qwen3.

Calidad exploratoria: **3/4 criterios principales satisfechos**. JSON correcto; comprensión con 100 completadas y tasa 5/105; función que ordena una copia y calcula el percentil correctamente. Aritmética incorrecta: respondió 240 tokens/s en lugar de 120. Comprensión y Python alcanzaron el límite de 512 tokens: sus elementos principales estaban presentes, pero las explicaciones terminaron truncadas. Se conserva ese dato junto a la puntuación.

### GPT-OSS 20B

El snapshot MXFP4-Q8 quedó completo: 11 archivos, 12 104 216 673 bytes y tres shards de pesos con SHA-256 verificado. Metal reconoció `GptOssForCausalLM` y seleccionó MLX GPU. La aplicación estaba disponible antes de cada intento.

| Intento | Secuencias / fracción | Máximo incremento de swap muestreado | Mínimo libre | Resultado |
|---|---|---:|---:|---|
| `serial-01` | 1 / 0,80 | 1626,87 MiB | 21 % | Guard por swap antes de readiness |
| `serial-02` | 1 / 0,72 | 747,68 MiB | 5 % | Guard por memoria libre antes de readiness |
| `concurrent-01` | 4 / 0,72 | 1175,13 MiB | 9 % | Guard por memoria libre antes de readiness |

La revisión v4 redujo la reserva de caché conservando contexto, carga y límites de protección. Los dos últimos intentos tampoco llegaron a aceptar peticiones. El guard terminó exclusivamente el grupo del motor y el puerto 8000 quedó libre en los tres casos. Los máximos son muestras periódicas; la memoria puede seguir cambiando durante la parada.

**Descartado para este banco compartido en las condiciones observadas.** TTFT, rendimiento, contratos de generación y calidad son **no evaluables** para GPT-OSS: no hubo peticiones servidas. Este resultado no demuestra una incompatibilidad general con todos los Mac de 24 GB; incluye la carga de otras aplicaciones y los límites operativos fijados. Reducir caché no evitó el pico durante la carga del modelo. No se elevaron los límites para forzar su admisión.

### Comprobación de fidelidad

El fallo aritmético de Qwen3 se contrastó con MLX-LM directamente, usando el mismo checkpoint, los mismos 62 tokens del prompt de chat, thinking desactivado y muestreo greedy. La referencia produjo exactamente la misma respuesta de 160 tokens/s. Este caso no mostró divergencia entre las dos rutas; es una comprobación puntual, no una prueba general de equivalencia numérica. Evidencia: `direct-qwen3.json`, `direct-qwen3.log` y `direct_qwen3.py` en el directorio local del piloto.

## Selección y comprobación final

Se selecciona **Qwen3 8B 4bit** para continuar con Azure y el replay. Su menor consumo y los dos perfiles operables ofrecen margen frente a Qwen3.5, que rozó el guard de swap. GPT-OSS quedó fuera por los rechazos de admisión. La calidad exploratoria de Qwen3 fue 2/4; se acepta esa limitación para estudiar comportamiento de inferencia con carga sintética, sin atribuirle una calidad general superior.

Después de los intentos GPT-OSS se repitió Qwen3 en orden **concurrent → serial**, sin cambiar sus parámetros. `concurrent-02` y `serial-04` completaron de nuevo los contratos, las métricas, la disponibilidad de la aplicación y la parada:

| Medida | Una secuencia (`serial-04`) | Cuatro secuencias (`concurrent-02`) |
|---|---:|---:|
| Arranque hasta `/health` | 49,31 s | 36,67 s |
| P95 TTFT, entrada 128 / salida 32 | 353 ms | 300 ms |
| P95 TTFT, entrada 512 / salida 32 | 1162 ms | 1123 ms |
| P95 TTFT, ráfaga 128 / 64 | 11 731 ms | 4144 ms |
| Salida agregada en ráfaga | 39,49 tokens/s | 86,62 tokens/s |
| Completadas en ráfaga | 0,617/s | 1,353/s |
| Máximo ejecutándose / esperando | 1 / 7 | 4 / 4 |
| Errores en 20 peticiones de rendimiento | 0 | 0 |
| Máximo incremento de swap muestreado | 604,75 MiB | 0 MiB |
| Mínimo de memoria libre indicado por el sistema | 23 % | 49 % |

Las cuatro respuestas de calidad del nuevo serial coinciden exactamente con las anteriores. Sus contadores suman 26 peticiones, 5384 tokens de entrada y 1771 de salida; concurrent suma 22, 5120 y 928. Las cuatro ejecuciones Qwen3 usadas para la selección verificaron los perfiles y se mantuvieron dentro de los límites operativos.

La variación de latencias entre repeticiones es grande. El orden y el estado del host no estuvieron controlados como en una calibración; no se atribuye toda diferencia a la concurrencia ni se calcula una mejora estable entre modelos. La ráfaga sí verifica que el motor ejecuta hasta cuatro peticiones y que cambian las colas. Los arranques medidos de Qwen3, de 36,67 a 49,31 s en estos cuatro ensayos, deberán contarse al evaluar cambios de perfil.

El [manifiesto de selección](../../config/inference-selection.json) fija revisión, hashes de pesos/tokenizer, cuantización, lock del runtime y parámetros probados. El [resumen verificable](resultados/pilot-results.json) conserva medidas, fallos y hashes de sus registros locales. Los pesos, recursos detallados y registros por petición permanecen fuera de Git. La auditoría local `audit_results.py` recalculó P95 y tasas, contrastó uso y contadores, verificó salud, scrape, límites, máximos de concurrencia y puertos liberados.

**Cierre de CP-03:** runtime instalado, tres snapshots verificados, admisión comparada, selección trazable y dos perfiles probados con la aplicación levantada. La estabilidad comprobada se limita a estas cargas breves. No se ha validado el SLO de 800 ms: las entradas de 512 tokens lo superan incluso en la repetición más rápida. La duración sostenida, el dominio predictivo y la concurrencia definitiva quedan para CP-08; el controlador y el beneficio neto del cambio, para CP-10.

## Integración pendiente

Este ejecutor es una herramienta local de ensayo. El panel conserva el estado del motor pendiente de integración; todavía no existe control de inferencia desde la interfaz ni se usan estos resultados para recomendar cambios. Observación y control se incorporan en sus checkpoints.

## Fuentes de compatibilidad

La configuración se contrastó con la documentación de [instalación de vLLM-Metal 0.29.0](https://github.com/vllm-project/vllm-metal/blob/v0.29.0/docs/installation.md), [modelos soportados](https://github.com/vllm-project/vllm-metal/blob/v0.29.0/docs/supported_models.md) y [presupuesto de caché](https://github.com/vllm-project/vllm-metal/blob/v0.29.0/vllm_metal/v1/cache_policy.py). La compatibilidad declarada no sustituye los ensayos locales; GPT-OSS figura con soporte experimental de atención paginada.
