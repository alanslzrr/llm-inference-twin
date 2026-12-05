# Campaña experimental y calibración · CP-08

**CP-08 validado el 14 de noviembre de 2026.** Este bloque ejecuta una campaña reproducible, ajusta una referencia del servicio y la valida en un intervalo distinto. La referencia queda congelada antes del test final, que continúa reservado.

## Diseño fijado antes de las mediciones

La [planificación de cargas](../../config/campaign-loads-v1.json) mantiene Conversation, contexto de 2048 tokens, selección Qwen3 y reglas de exclusión de CP-04. El [protocolo de campaña](../../config/campaign-protocol-v1.json) utiliza ventanas de 600 segundos y conserva el mínimo de 100 envíos, los límites de emisión, la concurrencia cliente, el timeout y las guardias de memoria del replay.

| Etapa | Perfiles | Condiciones | Repeticiones | Ensayos | Replay previsto |
|---|---|---|---|---|---|
| Admisión | Serial / concurrente | Carga inicial común | 1 | 2 | 20 min |
| Calibración | Serial / concurrente | Tres niveles y transición alto→bajo | 2 | 16 | 320 min |
| Ajuste | Serial / concurrente | Condiciones comparables, otro día | 1 | 8 | 160 min |

Son **26 ensayos y 500 minutos de replay**, además de arranque, calentamiento, drenaje y 15 segundos entre ensayos. Cada ensayo arranca un motor propio, lo calienta y comprueba cola vacía antes del replay. Los dos perfiles usan exactamente las mismas peticiones y semilla en cada condición. En calibración se invierte el orden de perfiles entre repeticiones y se ordenan los bloques con semilla 23. No se mezclan ventanas de la misma ejecución como si fueran repeticiones independientes.

Los nombres `low`, `medium` y `high` indican niveles de ocupación planificada: el coste de servicio por token estimado en un ensayo serial, sumado por ventana y dividido por su duración. Rondan 0,5; 0,63 y 0,8. Solo las mediciones permiten clasificarlos como baja carga o proximidad al límite. No se promete que un nivel planificado produzca el mismo régimen en ambos perfiles ni en otro día de la traza. La sobrecarga sostenida no se mide: el replay la invalida al alcanzar 32 peticiones activas y el gemelo se abstiene fuera del dominio medido. La transición comienza con un tramo alto y reduce después el ritmo sin reiniciar el motor; permite observar pendientes reales al comienzo de la segunda ventana. No se inyecta una cola ficticia.

La calibración utiliza intervalos del 12 de mayo y el ajuste del 16 de mayo de 2024, dentro de las particiones originales. Los intervalos de ajuste se eligen por la cercanía de su carga planificada a cada condición de calibración, sin utilizar respuestas. Los días 17–18 no se reproducen en CP-08. La inspección del CSV para preparar datos no equivale a medir el servicio con el test.

Se mantienen la aplicación, Python y Prometheus levantados. Deben conservarse el equipo y las condiciones de trabajo entre bloques; el ejecutor registra salud, memoria, tiempos y configuración, pero no controla las demás aplicaciones ni demuestra equilibrio térmico. Las repeticiones y el orden contrabalanceado ayudan a observar variación; no eliminan por sí solos esos factores. Los pesos, cuantización, contexto, lotes, generación, semilla y configuración fija son los de la selección versionada. La única diferencia de perfil prevista es `max_num_seqs=1/4`.

## Preparación y cambios de carga

La preparación verifica de nuevo el archivo completo y sus 27 303 999 filas. No añade filtros por longitud para conseguir mejores latencias: excluye únicamente las peticiones incompatibles con las reglas ya establecidas. Conserva cada fila, motivo, longitud y hueco temporal.

El mayor conjunto preparado contiene 373 peticiones compatibles. El máximo de 32 peticiones cliente activas, 1536 MiB de crecimiento de swap y 10 % de memoria libre permanece intacto.

La campaña no se genera si una ventana tiene menos de 100 envíos previstos, supera 0,85 de ocupación planificada o, en ajuste, queda fuera del rango planificado de calibración.

| Carga | Envíos previstos por ventana de 600 s | Ocupación planificada | Excluidas / originales |
|---|---|---|---|
| admission-low | 107 | 0,49 | 64 / 171 |
| calibration-low | 119, 117 | 0,54, 0,49 | 107 / 343 |
| calibration-medium | 150, 154 | 0,61, 0,65 | 154 / 458 |
| calibration-high | 189, 184 | 0,80, 0,80 | 193 / 566 |
| calibration-high-low | 182, 109 | 0,78, 0,45 | 171 / 462 |
| tuning-low | 117, 120 | 0,54, 0,49 | 119 / 356 |
| tuning-medium | 153, 154 | 0,63, 0,64 | 154 / 461 |
| tuning-high | 183, 187 | 0,79, 0,77 | 219 / 589 |
| tuning-high-low | 187, 114 | 0,78, 0,46 | 178 / 479 |

Estas cifras acreditan suficiencia **planificada**. Un retraso, una petición no enviada, un fallo, una respuesta incompleta o una guardia pueden invalidar el ensayo real.

Las cargas uniformes conservan una escala constante. La transición usa dos segmentos contiguos con escalas distintas; ambos cubren el intervalo de origen completo. Su escala global representa solo la duración equivalente. El replay conserva los segmentos y deja `effective_time_scale` nulo para evitar presentar la transición como una escala constante. Las fronteras son inclusivas al inicio y exclusivas al final; el cálculo conserva microsegundos de origen y redondea a nanosegundos.

## Ejecución y procedencia

El manifiesto de campaña fija hashes de protocolo, plan, selección y cada carga, incluidas sus exclusiones. La ejecución exige aceptar exactamente ese hash. Revalida las dependencias antes de cada ensayo y utiliza la reserva global y el almacén de experimentos de la aplicación. Se identifica con el actor local `local-campaign`; no afirma una autorización de sesión web.

Las fases, peticiones, resultados y paradas se pueden consultar en Experimentos y Actividad. Cada ensayo tiene un identificador y una clave determinista; una nueva invocación omite ensayos ya registrados, incluso si fallaron. Solo sigue disponible el ensayo cuyo motor no llegó a abrir el replay; su intento se conserva. Un proceso interrumpido o un resultado inválido no se repite automáticamente. La revisión de un fallo requiere conservar su evidencia y planificar una nueva versión o un nuevo ensayo explícito.

La calibración exige admisión completada correctamente en ambos perfiles. El ajuste está bloqueado hasta registrar el resultado terminal de todos los ensayos de calibración. La CLI de campaña no ofrece una etapa de test; el lector de replay también lo rechaza aunque se intente incluirlo en las particiones permitidas. La web ordinaria conserva la preparación limitada a `calibration-smoke`; los intervalos ampliados se ejecutan desde la CLI de campaña revisada.

## Referencia del servicio y ausencia de información futura

La referencia simula el planificador del motor paso a paso, con la [especificación versionada](../../config/calibration-reference.json). En cada paso, las secuencias en ejecución generan un token y el presupuesto restante de 512 tokens se dedica a fragmentos de prefill en orden de llegada. `max_num_seqs` limita las secuencias simultáneas: una en el perfil serial y cuatro en el concurrente. Cada paso cuesta un tiempo fijo más un tiempo por token de prefill. El P95 de TTFT de una ventana depende del orden y la composición de las peticiones que forman la cola; la simulación conserva ambos.

Los dos parámetros de cada perfil se eligen en una rejilla fijada, minimizando el mayor error logarítmico del P95 en las ventanas válidas de calibración. Los objetivos se recalculan desde los eventos originales y se contrastan hashes, perfil, manifiesto y velocidad. Los ensayos de admisión y de ajuste nunca intervienen. Los fallos, ventanas insuficientes y ensayos sin resumen permanecen registrados.

El dominio son los rangos observados en calibración de llegadas por segundo, tokens de entrada y de salida ofrecidos por segundo y peticiones cliente pendientes al inicio, con un margen del 5 % de su escala. Fuera de él, la referencia se abstiene. Las peticiones pendientes no se denominan cola interna del motor: incluyen trabajo cliente aún sin resolver.

Se separan tres resultados:

- **Oráculo de carga:** simula el calendario y las longitudes futuras conocidas del replay desde un motor caliente y vacío. Mide el error de la referencia de rendimiento; no es un forecast causal. La simulación usa el instante de envío programado y el objetivo, el envío real; la diferencia está acotada por el retraso de emisión.
- **Causal:** a cada frontera simula los envíos ya observados y repite hacia delante los de los 600 segundos anteriores. Las solicitudes abiertas toman la longitud media de las completadas; se excluyen próximas filas, `output_tokens` solicitado, `max_tokens` y uso final de solicitudes abiertas. Requiere al menos 100 llegadas observadas y 30 salidas completadas.
- **Baseline de persistencia de métricas:** usa el P95 conocido y el rendimiento de la ventana anterior, sin consultar el objetivo futuro. Se abstiene cuando no dispone de muestras o primeras salidas suficientes.

La primera ventana inicializa el historial. Las oportunidades causales y del baseline comienzan en la segunda; el informe publica sus denominadores por separado de los del oráculo. Un fallo dentro de una oportunidad evaluada reduce cobertura; la abstención nunca cuenta como acierto. La auditoría conserva también ventanas inválidas y las posteriores al cierre planificado solo como drenaje, fuera de los objetivos de la campaña.

## Ajuste, congelación y presentación

El ajuste no modifica parámetros, dominio ni objetivos de entrenamiento. Exige, **por perfil y con carga conocida**, dos ejecuciones de calibración por condición, cobertura mínima del 80 % y errores relativos máximos de 15 % en P95 de TTFT y 10 % en rendimiento en cada ventana predicha. Publica mediana, máximo, fracción que cumple y cobertura. El modo causal y el baseline se publican con los mismos indicadores y no deciden la congelación: en un cambio de nivel su error procede del pronóstico de carga. Un objetivo cero con predicción distinta de cero no tiene error relativo finito y no puede pasar el criterio.

Si faltan ensayos o no se superan los criterios, el informe conserva la referencia candidata y prohíbe congelarla. Una congelación aceptada conserva modelo, parámetros, validación, dataset, código y hashes antes de cualquier test final; no implica que ese test ya se haya superado. Los artefactos anteriores no se sobrescriben.

Gemelo muestra ensayos registrados, ventanas suficientes por perfil, dominio, errores y cobertura por perfil y modo, y enlaces a cada ejecución. Comprueba integridad de los artefactos y correspondencia con selección e implementación; una evidencia ausente, alterada o incompatible no acredita calibración. El informe sigue separado del estado vivo del motor.

## Comandos

Preparar una nueva salida; los directorios existentes se conservan:

```sh
uv run --locked python scripts/prepare_traces.py \
  --plan config/campaign-loads-v1.json \
  --output data/prepared/azure-cp08
uv run --locked python scripts/campaign.py prepare \
  --prepared data/prepared/azure-cp08 \
  --output storage/campaigns/cp08/manifest.json
```

Después de revisar su población, exclusiones y orden, ejecutar una etapa con el hash emitido por la preparación:

```sh
uv run --locked python scripts/campaign.py execute \
  --campaign storage/campaigns/cp08/manifest.json \
  --accept-review-sha256 HASH_REVISADO --stage admission --limit 2
```

Las etapas siguientes son `calibration` (16 ensayos) y `tuning` (8). El límite por invocación es explícito; por defecto ejecuta uno. La parada de una ejecución puede solicitarse desde la aplicación. La guardia de recursos o la parada del operador termina el lote actual.

Construir un informe con los ensayos disponibles:

```sh
uv run --locked python scripts/calibrate_profiles.py \
  --campaign storage/campaigns/cp08/manifest.json \
  --output storage/calibration/INFORME_NUEVO
```

Añadir `--freeze` solo cuando el informe cumpla las condiciones: el comando comprueba que estén completas y rechaza congelaciones prematuras. Los resultados detallados permanecen en `storage/` y `.local/evidence/cp08/`, ignorados por Git. No se instalaron bibliotecas adicionales.

## Evidencia de este bloque · 14/11/2026

Los 26 ensayos se ejecutaron con la aplicación levantada, en corriente y con el reposo del equipo bloqueado: el reloj monotónico que programa el replay se detiene mientras el Mac duerme. El registro de energía del sistema no muestra reposos durante la calibración ni el ajuste.

Las admisiones completaron 107/107 peticiones en ambos perfiles, con contadores del motor coincidentes y sin guardias; su resumen está en la [evidencia de admisión](resultados/campaign-preparation-results.json). La admisión concurrente coincidió con un reposo del equipo: confirma el funcionamiento del perfil, pero su latencia no se utiliza.

Los 24 ensayos de calibración y ajuste son válidos y sus 48 ventanas, evaluables. No hubo fallos, peticiones sin enviar ni disparos de guardia; el máximo de peticiones cliente activas fue 14. Las dos repeticiones de calibración difieren como mucho un 3,4 % en el P95 de cada ventana.

| Condición | P95 de TTFT serial | P95 de TTFT concurrente |
|---|---|---|
| low | 16,3 s, 8,4 s | 10,6 s, 6,0 s |
| medium | 11,8 s, 21,0 s | 8,1 s, 10,3 s |
| high | 15,3 s, 26,4 s | 9,2 s, 8,4 s |
| high-low | 16,0 s, 13,5 s | 8,9 s, 6,6 s |

Valores de la primera repetición por ventana. El perfil concurrente reduce el P95 en todas las condiciones de calibración y de ajuste. Ningún P95 se acerca al objetivo de 800 ms.

Los parámetros ajustados son 20 ms por paso y 2,1 ms por token de prefill en el perfil serial, y 10 ms y 2,4 ms en el concurrente. En ajuste:

| Perfil | Modo | Ventanas predichas | Error P95 TTFT, mediana / máximo | Error de rendimiento, máximo |
|---|---|---|---|---|
| Serial | Oráculo | 7/8 | 3,5 % / 6,0 % | 0 % |
| Serial | Causal | 3/4 | 34,6 % / 42,1 % | 62,6 % |
| Serial | Persistencia | 0/4 | — | — |
| Concurrente | Oráculo | 8/8 | 2,7 % / 9,4 % | 0 % |
| Concurrente | Causal | 4/4 | 7,3 % / 20,1 % | 62,6 % |
| Concurrente | Persistencia | 1/4 | 7,5 % / 7,5 % | 5,0 % |

La referencia supera los criterios con carga conocida en ambos perfiles y quedó congelada en `storage/calibration/cp08-frozen`, sin ejecutar el test. Una ventana serial queda fuera del dominio por sus peticiones pendientes iniciales y reduce la cobertura. Por debajo de la capacidad, el rendimiento sigue a las llegadas y el criterio de rendimiento es poco exigente. El pronóstico causal falla en los cambios de nivel: su error procede de prever la carga, no del servicio. Los errores de ajuste sirvieron para elegir la referencia; la estimación independiente corresponde al test reservado.

Pasaron 145 pruebas Python, comprobaciones de lock/Ruff/formato, contratos sin deriva, TypeScript y build. Pasaron 13 pruebas de navegador y una auditoría nativa de lectura que contrasta API, SQLite y artefactos de los 26 ensayos, comprueba Gemelo y captura escritorio/móvil con axe sin violaciones. Se inspeccionaron las capturas.

## Referencias de diseño

La separación temporal y la restricción de las entradas siguen la definición de fuga de información de [scikit-learn](https://scikit-learn.org/stable/common_pitfalls.html#data-leakage). El uso de bloques y repeticiones se apoya en el [manual de diseño experimental de NIST](https://www.itl.nist.gov/div898/handbook/pri/section3/pri332.htm). La implementación es propia con la biblioteca estándar; estas referencias no acreditan la precisión de este gemelo.
