# Alcance y viabilidad de LLM Inference Twin

**Revisión técnica inicial: 22 de septiembre de 2026. Repaso funcional: 26 de octubre de 2026.**

En este informe desarrollo el alcance del gemelo, la viabilidad de las herramientas y el plan de ensayos. Las decisiones están recogidas en [el registro de decisiones](../desarrollo/decisiones.md). El proyecto se encuentra en fase de diseño y validación documental; los resultados experimentales se obtendrán durante la implementación.

## 1. Propósito y estado del proyecto

Quiero construir un **gemelo digital de un servicio propio de inferencia LLM**: observaré su estado real, estimaré su comportamiento, compararé configuraciones y aplicaré cambios autorizados cuyo efecto vuelva al gemelo. Las trazas de Azure me servirán como carga de trabajo.

El sistema utilizará Next.js, un sistema de diseño, Better Auth y un backend Python. La vía de ejecución de vLLM estudiada para mi Mac es vLLM-Metal, con MLX.

Mi objetivo es estimar el P95 de TTFT y el rendimiento durante ventanas de operación estable y recomendar configuraciones que atiendan la carga respetando el SLO. Como primer experimento, propongo comparar dos configuraciones de una instancia del Mac bajo la misma carga.

La propuesta fija un SLO de 800 ms y errores máximos del 15 %/10 %, cuya viabilidad comprobaré mediante ensayos. El principal riesgo técnico es representar la interacción entre carga, cola y concurrencia cerca de la saturación. El gemelo indicará «no evaluable» cuando la observación quede fuera de su dominio validado.

### Base de la revisión

- He contrastado documentación y código oficiales de vLLM usando **v0.29.0** como referencia técnica reproducible.
- La revisión de Azure 2024 abarca documentación, notebook, metadatos de descarga y muestras iniciales/finales de los CSV. El análisis estadístico completo corresponde a la preparación de los ensayos.
- He revisado la documentación de Prometheus sobre histogramas y percentiles.
- He comprobado que mi banco local es un MacBook Pro M4 Pro con 14 núcleos CPU y 24 GB de memoria unificada.

## 2. Qué puedo obtener de las trazas de Azure

He identificado como fuente [AzureLLMInferenceDataset2024](https://github.com/Azure/AzurePublicDataset/blob/207bed67dd10090b28ad4f745b2cfd41a11aace4/AzureLLMInferenceDataset2024.md). Usaré sus campos con el significado original:

| Campo original | Significado |
|---|---|
| `TIMESTAMP` | Instante de invocación. |
| `ContextTokens` | Cantidad de tokens de entrada. |
| `GeneratedTokens` | Cantidad de tokens generados. |

En las muestras CSV 2024 he comprobado la zona `+00:00`. El esquema contiene tiempos y longitudes; carece de prompts, latencias, TTFT, modelo, hardware e información de sesiones o prefijos compartidos. El repositorio ofrece **Code** y **Conversation**. Según el [notebook publicado](https://github.com/Azure/AzurePublicDataset/blob/207bed67dd10090b28ad4f745b2cfd41a11aace4/analysis/AzureLLMInferenceDataset2024.ipynb), contienen aproximadamente 16,8 y 27,3 millones de solicitudes, respectivamente, y cada archivo cubre siete días.

De esta revisión extraigo cuatro condiciones para mi experimento:

1. **Reproduciré carga sintética guiada por una traza real.** Conservaré los tiempos y las parejas de longitudes de entrada/salida.
2. **Usaré mi servidor como verdad de referencia.** Compararé las predicciones con sus latencias y su rendimiento observados.
3. **Mediré antes de fijar la escala.** Ajustaré el factor de carga a la capacidad observada del Mac.
4. **Identificaré la variante de cada ensayo.** Propongo comenzar con Conversation y evaluar Code como contraste de generalización.

Incorporaré la atribución CC-BY y la referencia **DynamoLLM, HPCA 2025**, solicitadas por la documentación del dataset, además del enlace al repositorio.

## 3. Cómo funciona vLLM y cómo condiciona mi modelo

Al revisar [la optimización de vLLM v0.29.0](https://docs.vllm.ai/en/v0.29.0/configuration/optimization/), distingo admisión/preprocesamiento, espera de planificación, procesamiento del contexto (*prefill*) y generación incremental (*decode*). Con **continuous batching**, distintas solicitudes comparten iteraciones y recursos; al terminar unas pueden entrar otras. Por eso tendré que registrar la configuración de chunked prefill, los presupuestos de tokens, la concurrencia y la memoria KV.

En el modelo mantendré separadas estas magnitudes:

- **TTFT:** tiempo hasta la primera salida.
- **Latencia total:** tiempo hasta terminar la respuesta.
- **Decode posterior:** ocupación de recursos que puede retrasar otras solicitudes, aunque no forme parte del TTFT de esa misma solicitud.

Esta descomposición permite interpretar la medida:

`TTFT cliente ≈ transporte/preprocesamiento + espera + trabajo hasta primera salida + retorno`

En mi propuesta inicial incluí `ServiceTime = α·InputTokens + β·OutputTokens + γ`. Esta fórmula puede servir como referencia de coste o duración aislada. Estimar TTFT y P95 con batching continuo requiere representar además la espera, la concurrencia y la interacción entre solicitudes.

### Caché y control de variables

La [caché de prefijos](https://docs.vllm.ai/en/v0.29.0/features/automatic_prefix_caching/) permite reutilizar cómputo de entradas compartidas. Como Azure 2024 carece de información sobre esos prefijos, propongo desactivar prefix caching en el experimento de referencia y mantener la KV cache de generación. El estudio de reutilización de prefijos requeriría una carga específica.

Fijaré versiones de core/plugin, modelo y revisión, tokenizer, hardware, precisión o cuantización, contexto máximo, memoria y caché para cada experimento. Propongo variar primero `max_num_seqs` entre perfiles medidos para aislar su efecto. Cada nueva variable tendrá una comparación controlada y su correspondiente validación.

## 4. Stack, interfaz y responsabilidades

He decidido usar **Next.js para la interfaz, un sistema de diseño propio del proyecto, Better Auth y Python para el backend y el gemelo**. La distribución técnica es:

| Herramienta o decisión | Para qué la usaré | Qué queda por concretar |
|---|---|---|
| vLLM-Metal y un LLM compatible con mi Mac | Inferencia en Apple Silicon y telemetría. | Validar pareja de versiones, checkpoint y configuración mediante benchmark. |
| Python | Replay, observación, preparación de datos, modelo de rendimiento, recomendaciones y control del servicio. | Definir la API de comunicación con Next.js. |
| Next.js | Estado del sistema, escenarios, comparación de perfiles, resultados, autenticación y aprobación de acciones. | Recomiendo TypeScript para los contratos de la aplicación; versiones y estructura se fijarán al implementar. |
| Sistema de diseño | Tokens visuales, tipografía, espaciado, componentes, estados y patrones de interacción consistentes. | Concretar la biblioteca de componentes. |
| Better Auth | Inicio y cierre de sesión, validación de acceso y atribución de acciones. | Configurar el acceso y la lista de operadores autorizados. |
| SQLite de Better Auth | Usuarios, cuentas y sesiones en un archivo local. | Crear las tablas mediante las migraciones de Better Auth y conservar el archivo en almacenamiento persistente. |
| Prometheus | Recoger `/metrics` por *pull* y permitir que el gemelo consulte el estado observado. | Comprobar señales efectivas en Metal y contrastarlas con los eventos cliente. |
| JSONL/CSV y manifiestos de ejecución | Conservar eventos, configuraciones, acciones y resultados experimentales trazables. | Definir esquemas e identificadores de ejecución. |

### Selección del modelo LLM

La selección sigue abierta. Busco la mejor calidad de respuesta compatible con una operación estable del servicio y la aplicación en los 24 GB de memoria unificada del Mac.

La consulta de [Can I Run](https://www.canirun.ai/) para este portátil, recogida el 22 de septiembre de 2026, ofrece estas referencias de chat, código y razonamiento:

| Modelo | Parámetros mostrados | Memoria estimada | Velocidad estimada | Índice AA mostrado |
|---|---|---|---|---|
| GPT-OSS 20B | 21B | 11,3 GB | ≈92 tok/s | 15 |
| Qwen 3.5 9B | 9B | 9,7 GB | ≈18 tok/s | 22 |
| Qwen 3 8B | 8B | 4,6 GB | ≈39 tok/s | Sin dato en la consulta |

Son los valores de la consulta aportada para el portátil. Can I Run estima memoria y velocidad mediante características del hardware y cuantización; esa estimación sirve para preseleccionar candidatos. El TTFT y el comportamiento bajo carga requieren mediciones con el motor y el checkpoint elegidos. [Metodología de Can I Run](https://www.canirun.ai/why).

La [matriz de vLLM-Metal 0.29.0](https://github.com/vllm-project/vllm-metal/blob/v0.29.0/docs/supported_models.md) recoge soporte para las familias Qwen3 y Qwen3.5, y soporte experimental para GPT-OSS. La compatibilidad depende también del formato: su integración GGUF admite un conjunto limitado de arquitecturas y cuantizaciones, y excluye K-quants, MoE e híbridos. Elegiré un checkpoint y formato admitidos para cada prueba, en lugar de trasladar directamente una cuantización de la calculadora.

Compararé calidad con tareas representativas y rendimiento con la carga sintética de Azure. Durante los ensayos estarán levantados Next.js, Python y Prometheus. Registraré presión de memoria y swap, contexto, concurrencia, TTFT, rendimiento y errores; el desglose de memoria del runtime se incluirá cuando su instrumentación lo permita. El resultado determinará el modelo, su revisión, cuantización y configuración. Cada perfil tendrá su propia prueba de memoria: cambiar concurrencia puede modificar las reservas internas del motor además del rendimiento.

### Autenticación, autorización y control

Usaré Better Auth dentro de Next.js y SQLite para usuarios, cuentas y sesiones. Esta configuración reúne el acceso en la aplicación web y mantiene la persistencia local. [Instalación](https://better-auth.com/docs/installation).

Montaré el handler de Better Auth en `/api/auth/[...all]`. Next.js validará la sesión mediante `auth.api.getSession` y comprobará el identificador del usuario contra una lista de operadores autorizados antes de servir datos protegidos o ejecutar acciones. Better Auth gestionará las cookies y el ciclo de vida de las sesiones. [Integración con Next.js](https://www.better-auth.com/docs/integrations/next).

El navegador se comunicará con Next.js. Para acceder a Python, Next.js utilizará un secreto interno guardado en el servidor. Python escuchará en una interfaz interna, verificará ese secreto y validará los parámetros de cada operación. La identidad registrada procederá de la sesión validada por Next.js. Los secretos y el archivo SQLite quedarán fuera del repositorio; el archivo se conservará entre reinicios.

El controlador aceptará configuraciones de una lista permitida y validará sus parámetros. Comprobaré los casos sin sesión, con sesión caducada, sin permiso y con una acción ya pendiente.

### Representación y despliegue

Representaré la estructura `host → servicio → modelo LLM` y vincularé configuración, señales y predicciones a sus elementos. Una vista 2D es la propuesta inicial para mostrar esas relaciones y sus estados.

Ejecutaré el motor Metal y el backend Python de control nativamente en el Mac, con entorno fijado y permisos para gestionar el proceso de inferencia. Los componentes portables podrán ejecutarse en contenedores coordinados por un procedimiento de arranque/parada. Esta separación responde a las [limitaciones de GPU de Docker Desktop](https://docs.docker.com/desktop/features/gpu/). Probaré la reproducción del despliegue en otro Mac compatible, registrando sus condiciones de hardware.

El motor, la telemetría y el controlador utilizarán interfaces internas. Configuraré la URL base de la aplicación en Better Auth.

El flujo que voy a implementar es:

```text
Azure CSV → reproductor Python → servidor de inferencia real
                    │                        │
                    │ eventos                └── /metrics ← Prometheus
                    └──────────→ gemelo Python ← consultas
                                      │
                                  estado/predicción
                                      ↓
                      Next.js + Better Auth + sistema de diseño
                                      │
                         operador autenticado
                                      │ aprobación
                                      ↓
                         Next.js valida sesión y autoriza
                                      │
                      controlador Python aplica perfil y registra
                                      │
                         nueva observación → gemelo Python
```

## 5. Contrato de reproducción

Propongo las siguientes reglas para implementar y validar el reproductor:

1. **Preservaré cada pareja entrada/salida y su orden temporal.**
2. **Rebasaré el tiempo** con `t_programado(i) = t_inicio + (timestamp_i − timestamp_0) / s`, donde `s > 0`. Con `s=1` conservaré el ritmo, con `s>1` aumentaré la carga y con `s<1` la reduciré. Registraré siempre `s` para identificar la transformación temporal aplicada.
3. **Generaré carga abierta:** programaré cada envío sin esperar la respuesta anterior. Mediré el retraso del generador porque una cola oculta del cliente o un semáforo restrictivo pueden suavizar el tráfico. Si alcanzo un límite de seguridad, marcaré el ensayo como inválido para esa reproducción.
4. **Controlaré la longitud de entrada:** probaré `/v1/completions` con IDs válidos del tokenizer y `add_special_tokens=false`. Evitaré plantillas de chat que añadan tokens y comprobaré `usage.prompt_tokens` en lugar de contar caracteres.
5. **Controlaré la longitud de salida en Metal:** probaré `max_tokens=GeneratedTokens`, `ignore_eos=true`, `temperature=0`, `n=1`, sin stops propios y con `--generation-config vllm`. Metal v0.29.0 rechaza `min_tokens>0`. Solicitaré el uso final en streaming y verificaré la longitud observada; si la respuesta se interrumpe sin ese recuento, quedará incompleto. Registraré interrupciones por errores o límites de contexto. [Validación Metal](https://github.com/vllm-project/vllm-metal/blob/v0.29.0/vllm_metal/platform.py#L244-L270).
6. **Comprobaré el contexto admisible:** `ContextTokens + GeneratedTokens <= max_model_len`. Conservaré las longitudes originales y registraré las filas incompatibles, su proporción y el efecto de excluirlas. Si la exclusión es importante, revisaré contexto, modelo o población de estudio antes de continuar.
7. **Haré reproducible el contenido sintético:** usaré semilla fija y tokens válidos, excluyendo tokens especiales deliberados. La variabilidad de tiempos se evaluará mediante repeticiones.
8. **Desactivaré reintentos automáticos durante las mediciones:** conservaré errores y timeouts, ya que reintentar modifica la carga ofrecida.

He revisado los contratos de entrada y límites en el [protocolo Completions](https://github.com/vllm-project/vllm/blob/v0.29.0/vllm/entrypoints/openai/completion/protocol.py) y los [parámetros de muestreo](https://github.com/vllm-project/vllm/blob/v0.29.0/vllm/sampling_params.py). Antes de un replay largo, comprobaré su cumplimiento contra la versión y el modelo que finalmente ejecute.

### Cómo evitaré que el predictor conozca el futuro

El reproductor conocerá la longitud objetivo para ejecutar la solicitud. La entrada del predictor causal estará restringida a observaciones disponibles en el momento de predecir. Excluiré próximas filas del CSV, longitudes finales de solicitudes abiertas y el `max_tokens` fijado por el replay, que revelaría artificialmente la longitud final.

Separaré tres modos de trabajo:

- **Calibración/oráculo:** impondré una carga futura conocida para evaluar el modelo de rendimiento sin mezclar su error con el del forecast.
- **Predicción causal:** usaré únicamente información disponible al emitir la recomendación; estimaré las longitudes de salida con solicitudes terminadas y declararé el posible sesgo de las largas que sigan abiertas.
- **What-if:** introduciré un escenario, por ejemplo +40 %, y estimaré la respuesta del servicio ante esa carga impuesta.

## 6. Contrato de observación y métricas

### Medida principal

Mediré **TTFT observado por el cliente** desde el envío HTTP efectivo hasta el primer fragmento no vacío de texto generado recibido por streaming. La primera salida visible será el evento de referencia; las cabeceras, los metadatos y los eventos vacíos quedan excluidos.

Registraré por separado el TTFT del servidor. La [implementación v0.29.0](https://github.com/vllm-project/vllm/blob/v0.29.0/vllm/v1/metrics/stats.py) lo calcula en el frontend del motor y lo publica al observar la primera salida. El TTFT cliente incluye además el trayecto de comunicación hasta recibirla.

### Reglas de agregación que propongo

| Aspecto | Regla de mi experimento |
|---|---|
| Ventana | Usaré 300 segundos no solapados, anclados al inicio de medición. |
| Cadencia y horizonte | Evaluaré cada 300 s durante operación. Para el perfil actual preveré los siguientes 300 s; tras un reinicio contrastaré una ventana estable de 300 s y mediré la transición por separado. |
| Cohorte TTFT | Agruparé las solicitudes enviadas en `[t, t+300)` y las conservaré aunque su primera salida llegue después del cierre. |
| Percentil | Ordenaré las muestras y tomaré la posición `ceil(0.95·N)`: P95 empírico por rango más próximo. |
| SLO objetivo | Evaluaré la viabilidad de P95 <0,8 s en al menos el 95 % de ventanas elegibles. |
| Errores y ausencia de primera salida | Los conservaré como incumplimientos. Publicaré también la fracción de todas las solicitudes que reciben salida antes de 0,8 s. |
| Solicitudes pendientes | Cerraré la etiqueta definitiva de la cohorte después de resolverla o alcanzar el timeout configurado; conservaré la censura hasta entonces. |
| Rendimiento principal | Mediré solicitudes completadas correctamente por segundo de ventana de finalización, separadas de solicitudes recibidas/s. |
| Rendimiento secundario | Informaré tokens de salida procesados/s como complemento a la tasa de éxito. |
| Calentamiento | Iniciaré la medición con servidor listo, calentamiento registrado y cola previa drenada. |
| Muestra mínima inicial | Propongo 100 solicitudes por ventana como punto de partida para evaluar P95. Revisaré su suficiencia estadística con el piloto y publicaré las ventanas con muestra insuficiente. |

Si fallos o censura impiden una comparación finita del P95, marcaré la fidelidad numérica de esa ventana como no evaluable. Esos casos permanecerán en el resultado del servicio y en el cálculo de cobertura.

### Prometheus

Propongo inicialmente un scrape cada 5 s, una antigüedad máxima de estado de 10 s para decidir y abstención cuando falten datos necesarios. Ajustaré esos parámetros con el piloto. El motor registra los eventos y el scrape recoge sus agregados; la resolución de las duraciones procede del registro de eventos.

Comprobaré estas [métricas upstream de vLLM v0.29.0](https://docs.vllm.ai/en/v0.29.0/usage/metrics/) durante el piloto en el Mac:

- `vllm:num_requests_running`, `vllm:num_requests_waiting`.
- `vllm:kv_cache_usage_perc`: proporción de KV ocupada, distinta de la utilización global de GPU.
- `vllm:time_to_first_token_seconds` y `vllm:e2e_request_latency_seconds`.
- `vllm:request_queue_time_seconds`, `vllm:request_prefill_time_seconds`, `vllm:request_decode_time_seconds`.
- `vllm:generation_tokens_total` y contadores de entrada, considerando su relación con caché y configuración.

En el piloto comprobaré que cola, actividad y contadores reaccionan correctamente con Metal. Las señales utilizadas por el predictor deberán superar esa comprobación; cualquier sustitución tendrá una equivalencia documentada.

He identificado dos precauciones en [loggers.py](https://github.com/vllm-project/vllm/blob/v0.29.0/vllm/v1/metrics/loggers.py):

1. Los buckets de TTFT alrededor del objetivo son 0,75 y 1 s. Para evaluar el umbral de 0,8 s directamente usaré los registros del cliente; el histograma agregado servirá de contraste.
2. Comprobaré las razones de finalización antes de sumar `request_success_total`. Mi referencia de éxito y longitud será el registro cliente del replay.

Cuando corresponda una agregación, uniré muestras o buckets compatibles antes de calcular el percentil. Distinguiré también el momento del evento del histograma de la cohorte de envíos elegida, siguiendo las [precauciones de Prometheus](https://prometheus.io/docs/practices/histograms/).

### Tiempo, calidad y registros

Usaré UTC para correlacionar procesos y reloj monotónico para programar intervalos y medir duraciones. Por petición guardaré ID de ejecución, fila, instancia y perfil; tiempo original, programado y efectivo; primera salida y finalización; longitudes esperadas y observadas; estado y error. Registraré también inicio del experimento y factor `s`.

Vincularé cada señal a su elemento del sistema y conservaré valor, unidad, tiempo y calidad/coherencia. Comunicación fallida, dato obsoleto, valor incoherente, cero válido y estado fuera del dominio del modelo tendrán representaciones distintas.

Como comprobación inicial del generador propongo P95 de retraso de emisión <=20 ms y retraso máximo de 100 ms. Son tolerancias experimentales que revisaré en el piloto y congelaré antes del test. Incumplirlas invalidará la reproducción de ese patrón de llegadas. Si intervienen hosts distintos, documentaré la sincronización; las duraciones del TTFT cliente se calcularán en un mismo reloj monotónico.

## 7. Modelo del gemelo

Propongo obtener perfiles empíricos del servicio bajo configuraciones identificadas. Mediré carga baja, próxima al límite y sobrecarga controlada, además de cambios de nivel que permitan observar la evolución de la cola.

La primera referencia propuesta es una tabla o curva de respuesta con interpolación dentro de perfiles medidos. Estimará directamente P95 y rendimiento por ventana.

Como entradas consideraré tasa de llegada, distribución de longitudes, cola/concurrencia inicial y configuración. Mantendré parejas de longitudes y ráfagas al construir los ensayos. El dominio del modelo quedará definido por los estados cubiertos por las medidas.

La validación determinará qué transiciones representa el modelo. Si la cola inicial, la mezcla o la variabilidad quedan fuera de lo medido, el sistema indicará «fuera del dominio». Para cubrir regímenes relevantes compararé alternativas condicionadas por carga y estado.

Para forecast propongo persistencia de la última ventana como baseline, con perfil de entrada y estimación causal de salida. Compararé alternativas separando error de forecast y error de rendimiento mediante los modos causal/oráculo.

La asimilación actualizará el estado observado y su validez en cada decisión. Durante el test mantendré congelados los parámetros del modelo.

## 8. Configuraciones reales y cierre del bucle

He elegido un sistema real con interacción aplicada. El experimento propuesto utiliza una instancia Metal y perfiles operativos medidos en el Mac, con autorización del operador para aplicar cambios.

Para la primera comparación estudiaré dos valores de `max_num_seqs`, manteniendo el resto idéntico y comprobando el backend paged. Elegiré esos valores durante la calibración, después de medir el modelo y el contexto seleccionados, y los congelaré antes del test.

La política buscará atender la carga cumpliendo SLO. Mantendré el perfil actual mientras cumpla y un cambio carezca de mejora demostrada. Recomendaré otro perfil validado cuando el actual incumpla y la alternativa satisfaga el objetivo según el margen empírico. Si faltan datos o todos los perfiles incumplen, mostraré la limitación.

Implementaré este ciclo: **observar → predecir escenarios → operador autenticado confirma → backend autoriza → pausar nuevas llegadas del experimento → drenar y aplicar perfil → verificar configuración y calentar → reanudar → observar y contrastar**. Los cambios de parámetros de arranque requerirán reinicio. Fijaré un tiempo máximo de drenaje a partir del piloto y lo congelaré antes del test; si se supera, cancelaré la reconfiguración y registraré la causa, manteniendo las peticiones activas. Registraré la pausa y el rebase temporal. El drenaje se comprobará con el estado real del motor: un timeout cliente por sí solo deja la finalización pendiente de verificar. El servidor de inferencia será interno y el controlador gestionará las admisiones del experimento.

Para cada acción guardaré `config_id`, identidad del actor, valor anterior/nuevo, versión del modelo empírico, hora de recomendación, autorización, aplicación efectiva y resultado. El controlador admitirá una acción pendiente cada vez y perfiles autorizados. Verificaré la idempotencia con claves de operación, incluido el refresco de la interfaz. Un único coordinador Python conservará estados y eventos en disco; tras una caída marcará lo inconcluso como interrumpido y reconciliará el estado del motor antes de admitir nuevas órdenes.

Durante drenaje, reinicio o calentamiento mostraré estado de transición y mediré indisponibilidad. Una pausa del replay delimita segmentos de operación separados. Evaluaré el SLO de esos segmentos y el coste de transición por separado.

Para el what-if A/B compararé ambos desde el mismo estado inicial validado y la misma carga supuesta; inicialmente, cola vacía y servidor caliente. Contrastaré la previsión de B con sus primeros 300 s estables después del calentamiento. Guardaré cuándo emití la previsión, qué carga asumí y cuándo comenzó la ventana efectiva. Si cambian carga o estado, separaré el error de carga y rendimiento o invalidaré la comparación. La evaluación del beneficio neto de cambiar durante una ráfaga requiere además contabilizar la transición y el vaciado de la cola.

Mostraré en cada decisión horizonte, perfil efectivo y candidatos, calidad, P95/rendimiento previstos, margen, dominio, acción y explicación. El resultado podrá ser `mantener`, `cambiar a un perfil validado` o `no evaluable`. El margen se expresará como diferencia respecto al umbral; una probabilidad exigiría su propia calibración.

La acción del ciclo modificará la configuración del servidor. Las conclusiones se referirán a los perfiles medidos sobre la GPU compartida del Mac; estudiar réplicas independientes requeriría recursos y ensayos específicos.

## 9. Cómo validaré tres resultados diferentes

### A. Fidelidad del gemelo

Separaré cronológicamente calibración, selección/ajuste y test. Reservaré segmentos que permitan observar carga baja, cambios y proximidad al límite, indicando qué regímenes están representados. El test final se ejecutará con la selección y los ajustes congelados.

La propuesta original fija máximos admisibles del 15 % en P95 TTFT y del 10 % en rendimiento. El criterio de evaluación propuesto aplica esos límites a cada ventana evaluable del dominio declarado. Publicaré mediana, máximo, fracción que cumple y cobertura. Los criterios quedarán fijados antes del test final.

Cuando el rendimiento real sea cero, informaré error absoluto y el caso de fallo por separado, ya que el error relativo queda indefinido.

### B. Cumplimiento del servicio

Mediré primero a baja carga para comprobar la viabilidad de 800 ms con el modelo y el contexto elegidos. Esa prueba permite identificar el coste de prefill y primera salida antes de estudiar los efectos de cola y concurrencia.

Si el objetivo resulta inviable, compararé alternativas de modelo, configuración, contexto y carga admisible antes de acordar otro SLO. Cualquier revisión quedará fijada antes del test final.

Al informar «95 % de ventanas», publicaré numerador y denominador. Con 20 ventanas, cada una representa un 5 % del total; la precisión estadística requiere estudiar además la variabilidad y la dependencia temporal. Decidiré duración y repeticiones a partir de esos factores y del tiempo disponible.

### C. Utilidad de la recomendación

Compararé la política con un perfil fijo y una regla reactiva basada en la última ventana. Mediré violaciones del SLO, falsos «cumple», cambios, throughput, cola e indisponibilidad. Analizaré los errores de decisión cerca del umbral de 800 ms y distinguiré rendimiento a baja carga de capacidad cerca de saturación. Evaluaré por separado la calidad de predicción y el beneficio neto tras reconfigurar.

Usaré el +40 % como escenario impuesto de cinco minutos. Evaluaré la respuesta del servicio y la adecuación de la cadencia de decisión a los cambios de carga observados.

También verificaré la parte de producto: inicio de sesión, restricciones de operación, estados de desconexión/transición, explicación de recomendaciones y confirmación del cambio efectivo.

## 10. Aportaciones adicionales

Entre las líneas que puedo comparar están más perfiles operativos, otros modelos de predicción de carga como Chronos, un contraste con Vidur, validación con la otra variante de Azure y análisis de desviaciones. Su prioridad dependerá de los resultados de los primeros ensayos, los requisitos de la aplicación y el tiempo disponible.

El análisis de desviaciones partirá de la calidad de los datos y del dominio del modelo. Atribuir una desviación a una causa concreta requeriría señales y experimentos capaces de distinguirla de otras explicaciones.

## 11. Próximos pasos y condiciones para avanzar

| Línea de trabajo | Qué voy a hacer | Evidencia necesaria |
|---|---|---|
| 0 | Concretar biblioteca de componentes y contratos entre Next.js y Python; preparar Better Auth, SQLite y el acceso de los operadores. | Diseño de interfaces y acceso con una cuenta autorizada. |
| 1 | Comparar candidatos de modelo capaces compatibles con 24 GB y fijar pareja core/plugin para los ensayos. | Soporte documentado y benchmark real de memoria, generación, contexto, concurrencia y estabilidad. |
| 2 | Perfilar Conversation: tasas, ráfagas, longitudes, filas incompatibles y segmentos temporales; guardar fuente y hash. | Saber qué carga represento y qué exclusiones introduce la configuración candidata. |
| 3 | Verificar streaming, longitudes y `/metrics`; realizar replay abierto y medir TTFT y retraso del generador. | Registros y señales coherentes; patrón de llegadas contrastado con los envíos efectivos. |
| 4 | Calibrar perfiles de referencia y construir el primer modelo; comparar alternativas si no explica los regímenes importantes. | Precisión en datos separados, dominio explícito y parámetros congelados antes del test. |
| En paralelo con 1–4 | Construir Next.js y el sistema de diseño; integrar Better Auth y la comunicación interna con Python. | Sesiones y permisos verificados, estados reales visibles y acciones autorizadas e idempotentes. |
| 5 | Demostrar observar → predecir → autorizar → aplicar configuración → observar y contrastar. | Identidad del actor, configuración efectiva, resultado y coste de transición registrados. |
| 6 | Evaluar aportaciones adicionales y completar verificación/despliegue. | Mejora frente a la referencia, trazabilidad de requisitos y reproducción documentada en otro Mac compatible. |

Avanzaré en contratos, diseño y autenticación mientras compruebo la inferencia. La calibración utilizará un replay cuyas longitudes, tiempos y señales hayan superado las comprobaciones del piloto.

### Puntos pendientes

1. **Biblioteca de componentes y configuración de acceso:** concretar la biblioteca, configurar Better Auth y los operadores autorizados.
2. **Motor y modelo:** validar generación, telemetría y aplicación de perfiles; fijar checkpoint, revisión, cuantización, contexto y escala a partir del benchmark. El Mac cumple los requisitos generales de [Metal](https://github.com/vllm-project/vllm-metal/blob/v0.29.0/docs/installation.md).
3. **Precisión y SLO:** comprobar los objetivos con ensayos de calibración y test separados.
4. **Despliegue:** comprobar el arranque coordinado del motor y controlador nativos con los componentes portables.


## 12. Repaso de viabilidad por requisito

**26 de octubre de 2026.** El diseño es implementable con el stack elegido; la capacidad y precisión se validarán mediante ejecución. He contrastado documentación de autenticación, API de inferencia, métricas, soporte Metal y esquema de trazas. El entorno local es arm64 y cumple el requisito de versión de macOS.

| Requisitos | Soporte y condición de aceptación |
|---|---|
| RF-01 · Acceso | Better Auth en Next.js; comprobar sesión, permisos y cierre. |
| RF-02–03 · Estado y servicio | Eventos cliente, manifiesto de arranque y métricas verificadas; identificar datos ausentes o antiguos. |
| RF-04 · Preparación | Python procesa fragmentos de traza y devuelve resúmenes; validar contexto, exclusiones y factor temporal. |
| RF-05–06 · Ejecución y parada | Coordinador Python, claves idempotentes y estados persistidos; probar carga abierta, límites y drenaje efectivo. |
| RF-07 · Resultados | Eventos por petición y agregación por ventana; paginar registros y conservar errores/recuentos incompletos. |
| RF-08–10 · Gemelo y escenarios | Modelo empírico sobre perfiles medidos; validar en datos separados y abstenerse fuera del dominio. |
| RF-11 · Control | Python nativo gestiona el proceso con perfiles permitidos; probar reinicio, calentamiento y fallo antes de habilitar cambios. |
| RF-12 · Actividad | Eventos y manifiestos locales enlazan actor, ejecución, escenario y resultado. |

Para demostrar el ciclo completo necesito cuatro evidencias: **modelo estable con toda la aplicación levantada; replay medido fielmente; dos perfiles operables y calibrados; cambio real seguido de evaluación**. La precisión, el cumplimiento del SLO y la mejora de un perfil sobre otro siguen siendo resultados experimentales. Los diagramas pueden representar estos estados y condiciones desde ahora.
