# Campaña experimental y calibración · preparación de CP-08

Este bloque prepara una campaña reproducible, el ajuste de una referencia empírica y su validación. **Preparar los instrumentos no acredita perfiles calibrados.** CP-08 permanece abierto hasta completar la campaña y medir errores, cobertura y dominio; el test final continúa reservado.

## Diseño fijado antes de las mediciones

La [planificación de cargas](../config/campaign-loads-v1.json) mantiene Conversation, contexto de 2048 tokens, selección Qwen3 y reglas de exclusión de CP-04. El [protocolo de campaña](../config/campaign-protocol-v1.json) conserva las ventanas de 300 segundos, mínimo de 100 envíos, límites de emisión, concurrencia cliente, timeout y guardias de memoria del replay.

| Etapa | Perfiles | Condiciones | Repeticiones | Ensayos | Replay previsto |
|---|---|---|---|---|---|
| Admisión | Serial / concurrente | Carga inicial común | 1 | 2 | 10 min |
| Calibración | Serial / concurrente | Tres ritmos y transición alto→bajo | 2 | 16 | 160 min |
| Ajuste | Serial / concurrente | Mismas clases de transformación, otro día | 1 | 8 | 80 min |

Son **26 ensayos y 250 minutos de replay**, además de arranque, calentamiento, drenaje y 15 segundos entre ensayos. Cada ensayo arranca un motor propio, lo calienta y comprueba cola vacía antes del replay. Los dos perfiles usan exactamente las mismas peticiones y semilla en cada condición. En calibración se invierte el orden de perfiles entre repeticiones y se ordenan los bloques con semilla 23. No se mezclan ventanas de la misma ejecución como si fueran repeticiones independientes.

Los nombres `low`, `medium` y `high` indican ritmos relativos planificados. Solo las mediciones permiten clasificarlos como baja carga, proximidad al límite o sobrecarga. No se promete que una velocidad nominal produzca el mismo régimen en ambos perfiles ni en otro día de la traza. La transición comienza con un tramo rápido y reduce después el ritmo sin reiniciar el motor; permite observar pendientes reales al comienzo de la segunda ventana. No se inyecta una cola ficticia.

La calibración utiliza intervalos del 12 de mayo y el ajuste del 16 de mayo de 2024, dentro de las particiones originales. Los días 17–18 no se reproducen en CP-08. La inspección del CSV para preparar datos no equivale a medir el servicio con el test.

Se mantienen la aplicación, Python y Prometheus levantados. Deben conservarse el equipo y las condiciones de trabajo entre bloques; el ejecutor registra salud, memoria, tiempos y configuración, pero no controla las demás aplicaciones ni demuestra equilibrio térmico. Las repeticiones y el orden contrabalanceado ayudan a observar variación; no eliminan por sí solos esos factores. Los pesos, cuantización, contexto, lotes, generación, semilla y configuración fija son los de la selección versionada. La única diferencia de perfil prevista es `max_num_seqs=1/4`.

## Preparación y cambios de carga

La preparación verifica de nuevo el archivo completo y sus 27 303 999 filas. No añade filtros por longitud para conseguir mejores latencias: excluye únicamente las peticiones incompatibles con las reglas ya establecidas. Conserva cada fila, motivo, longitud y hueco temporal.

El límite de preparación de esta campaña aumenta de 1000 a 3000 peticiones por carga para conservar un intervalo de ajuste con más de 1000 compatibles. Este límite controla filas preparadas, no peticiones concurrentes; el máximo de 32 peticiones cliente activas, 1536 MiB de crecimiento de swap y 10 % de memoria libre permanece intacto. El mayor conjunto preparado contiene 1252 peticiones compatibles.

Antes de observar respuestas se detectaron ventanas planificadas con 99 y 94 envíos. Se ampliaron los tramos lentos de seis a siete segundos de origen por ventana, conservando su duración local de 300 segundos y registrando la nueva escala. La preparación inicial se conserva localmente como intento anterior; la revisión ejecutable es `azure-cp08-v1-r2`.

| Carga | Envíos previstos por ventana de 300 s | Excluidas / originales |
|---|---|---|
| admission-low | 107 | 64 / 171 |
| calibration-low | 119, 117 | 107 / 343 |
| calibration-medium | 176, 202 | 195 / 573 |
| calibration-high | 408, 405 | 410 / 1223 |
| calibration-high-low | 402, 113 | 290 / 805 |
| tuning-low | 219, 209 | 228 / 656 |
| tuning-medium | 382, 309 | 332 / 1023 |
| tuning-high | 622, 630 | 652 / 1904 |
| tuning-high-low | 645, 175 | 378 / 1198 |

Estas cifras acreditan suficiencia **planificada**. Un retraso, una petición no enviada, un fallo, una respuesta incompleta o una guardia pueden invalidar el ensayo real.

Las cargas uniformes conservan una escala constante. La transición usa dos segmentos contiguos con escalas distintas; ambos cubren el intervalo de origen completo. Su escala global representa solo la duración equivalente. El replay conserva los segmentos y deja `effective_time_scale` nulo para evitar presentar la transición como una escala constante. Las fronteras son inclusivas al inicio y exclusivas al final; el cálculo conserva microsegundos de origen y redondea a nanosegundos.

## Ejecución y procedencia

El manifiesto de campaña fija hashes de protocolo, plan, selección y cada carga, incluidas sus exclusiones. La ejecución exige aceptar exactamente ese hash. Revalida las dependencias antes de cada ensayo y utiliza la reserva global y el almacén de experimentos de la aplicación. Se identifica con el actor local `local-campaign`; no afirma una autorización de sesión web.

Las fases, peticiones, resultados y paradas se pueden consultar en Experimentos y Actividad. Cada ensayo tiene un identificador y una clave determinista; una nueva invocación omite ensayos ya registrados, incluso si fallaron. Un proceso interrumpido o un resultado inválido no se repite automáticamente. La revisión de un fallo requiere conservar su evidencia y planificar una nueva versión o un nuevo ensayo explícito.

La calibración exige admisión completada correctamente en ambos perfiles. El ajuste está bloqueado hasta registrar el resultado terminal de todos los ensayos de calibración. La CLI de campaña no ofrece una etapa de test; el lector de replay también lo rechaza aunque se intente incluirlo en las particiones permitidas. La web ordinaria conserva la preparación limitada a `calibration-smoke`; los intervalos ampliados se ejecutan desde la CLI de campaña revisada.

## Referencia empírica y ausencia de información futura

El primer modelo es una tabla local interpretable. Sus entradas son tasa de llegadas, media y P95 de tokens de entrada/salida, variación de llegadas en diez subintervalos y peticiones cliente pendientes al inicio. Esta última señal no se denomina cola interna del motor: incluye trabajo cliente aún sin resolver.

El ajuste utiliza solo ventanas válidas de la etapa de calibración. Recalcula los objetivos y su suficiencia desde los eventos originales y contrasta hashes, perfil, manifiesto y velocidad. Los ensayos de admisión nunca entrenan el modelo. Los fallos, ventanas insuficientes y ensayos sin resumen permanecen registrados.

Para cada consulta se busca la ventana más próxima de cada ejecución independiente, según la mayor diferencia de características normalizada con escalas calculadas exclusivamente en calibración. Se necesitan al menos dos ejecuciones con soporte. La predicción es la mediana de sus objetivos y conserva los identificadores de soporte. Los candidatos de radio son 0,25; 0,5 y 1. Se rechazan características ausentes/no finitas, perfiles sin datos, consultas fuera de los límites observados más un margen fijo del 5 % de la escala, y consultas sin soporte suficiente. Estar dentro de los extremos de cada variable no basta para obtener una predicción.

Se separan tres resultados:

- **Oráculo de carga:** utiliza el calendario y las longitudes futuras conocidas del replay para medir el error de la referencia de rendimiento. No es un forecast causal.
- **Causal:** a cada frontera usa únicamente envíos de los 300 segundos anteriores y tokens de salida de solicitudes completadas antes de esa frontera. Excluye próximas filas, `output_tokens` solicitado, `max_tokens` y uso final de solicitudes abiertas. Estima carga futura mediante persistencia de esas características. Requiere al menos 100 llegadas observadas y 30 salidas completadas; declara el posible sesgo de las largas pendientes.
- **Baseline de persistencia de métricas:** usa el P95 conocido y el rendimiento de la ventana anterior, sin consultar el objetivo futuro. Se abstiene cuando no dispone de muestras o primeras salidas suficientes.

La primera ventana inicializa el historial. Las oportunidades causales y del baseline comienzan en la segunda; el informe publica sus denominadores por separado de los del oráculo. Un fallo dentro de una oportunidad evaluada reduce cobertura; la abstención nunca cuenta como acierto. La auditoría conserva también ventanas inválidas y las posteriores al cierre planificado solo como drenaje, fuera de los objetivos de la campaña.

## Ajuste, congelación y presentación

El ajuste no modifica escalas, límites ni objetivos de entrenamiento. Compara los radios fijados y exige, **por perfil y por modo causal/oráculo**, cobertura mínima del 80 % y errores relativos máximos de 15 % en P95 de TTFT y 10 % en rendimiento en cada ventana predicha. Publica mediana, máximo, fracción que cumple y cobertura. Un objetivo cero con predicción distinta de cero no tiene error relativo finito y no puede pasar el criterio.

La selección predefinida toma el menor radio que supera todos los criterios. Si faltan ensayos o no los supera, conserva la referencia candidata y prohíbe congelarla. Una congelación aceptada conserva modelo, radio, validación, dataset, código y hashes antes de cualquier test final; no implica que ese test ya se haya superado. Los artefactos anteriores no se sobrescriben.

Gemelo muestra ensayos registrados, ventanas suficientes por perfil, dominio cuando exista, errores/cobertura de los candidatos y enlaces a cada ejecución. Comprueba integridad de los artefactos y correspondencia con selección e implementación; una evidencia ausente, alterada o incompatible no acredita calibración. El informe sigue separado del estado vivo del motor. CP-09 incorporará escenarios y recomendaciones cuando exista dominio validado.

## Comandos

Preparar una nueva salida; los directorios existentes se conservan:

```sh
uv run --locked python scripts/prepare_traces.py \
  --plan config/campaign-loads-v1.json \
  --output data/prepared/azure-cp08-v1-r2
uv run --locked python scripts/campaign.py prepare \
  --prepared data/prepared/azure-cp08-v1-r2 \
  --output storage/campaigns/cp08-v1-r2/manifest.json
```

Después de revisar su población, exclusiones y orden, ejecutar una etapa con el hash emitido por la preparación:

```sh
uv run --locked python scripts/campaign.py execute \
  --campaign storage/campaigns/cp08-v1-r2/manifest.json \
  --accept-review-sha256 HASH_REVISADO --stage admission --limit 2
```

Las etapas siguientes son `calibration` (16 ensayos) y `tuning` (8). El límite por invocación es explícito; por defecto ejecuta uno. La parada de una ejecución puede solicitarse desde la aplicación. La guardia de recursos o la parada del operador termina el lote actual.

Construir un informe con los ensayos disponibles:

```sh
uv run --locked python scripts/calibrate_profiles.py \
  --campaign storage/campaigns/cp08-v1-r2/manifest.json \
  --output storage/calibration/INFORME_NUEVO
```

Añadir `--freeze` solo cuando el informe cumpla las condiciones: el comando comprueba que estén completas y rechaza congelaciones prematuras. Los resultados detallados permanecen en `storage/` y `.local/evidence/cp08/`, ignorados por Git. No se instalaron bibliotecas adicionales.

## Evidencia de este bloque · 12/11/2026

La [evidencia resumida](campaign-preparation-results.json) registra dos ensayos de admisión con la aplicación levantada:

| Perfil | Completadas | P95 de TTFT, ventana 0–300 s | Completadas en ventana / s | P95 retraso de emisión |
|---|---|---|---|---|
| Serial | 107/107 | 18 434,443 ms | 0,34 | 2,206 ms |
| Concurrente | 107/107 | 13 936,103 ms | 0,34 | 2,318 ms |

Ambas ventanas tienen 107 envíos, cero fallos y son evaluables. Los contadores del motor coinciden con 107 peticiones, 93 541 tokens de entrada y 3974 de salida. En ambos casos finalizan 102 peticiones dentro de los 300 segundos y cinco durante el drenaje. Web, Python y Prometheus responden 200; se verifican drenaje, liberación del puerto y ausencia de disparos de la guardia de recursos. Los dos P95 incumplen el objetivo de 800 ms. Una única repetición por perfil no acredita una mejora estable.

El informe `cp08-admission-v1` contiene **2/26 ensayos, ninguna ventana de entrenamiento o ajuste y ningún perfil calibrado**. Las dos ventanas de admisión se conservan como evidencia y se excluyen del entrenamiento. Quedan 24 ensayos y 240 minutos de replay, además de transiciones. No se calculó una precisión inexistente ni se habilitaron recomendaciones.

Pasaron 142 pruebas Python, comprobaciones de lock/Ruff/formato, contratos sin deriva, TypeScript y build. Pasaron 13 pruebas de navegador y una auditoría nativa de lectura que contrasta API, SQLite y artefactos, comprueba Gemelo y captura escritorio/móvil con axe sin violaciones. Se inspeccionaron las capturas. Un selector de alerta inicialmente ambiguo se acotó al mensaje de calibración; la repetición pasó. La vista deja pendientes los criterios sin ventanas de ajuste y no presenta su cobertura como una medida observada.

La copia de implementación de los dos ensayos iniciales conserva el ejecutor previo a añadir `load_timing.py` al inventario de copias. El módulo usado está fijado por el commit `7f408e4`; las ejecuciones siguientes también copiarán ese módulo. No se modificaron retrospectivamente los artefactos de admisión.

**CP-08 continúa en curso.** Se ha validado su preparación y la admisión nativa. Faltan repeticiones, regímenes efectivamente observados, dominio empírico, evaluación de ajuste y congelación aceptada.

## Referencias de diseño

La separación temporal y la restricción de las entradas siguen la definición de fuga de información de [scikit-learn](https://scikit-learn.org/stable/common_pitfalls.html#data-leakage). El uso de bloques y repeticiones se apoya en el [manual de diseño experimental de NIST](https://www.itl.nist.gov/div898/handbook/pri/section3/pri332.htm). La implementación es propia con la biblioteca estándar; estas referencias no acreditan la precisión de este gemelo.
