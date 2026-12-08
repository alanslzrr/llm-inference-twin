# Observación y resultados · CP-07

Implementado y validado el 12 de noviembre de 2026. La interfaz enlaza el estado actual del motor con los resultados históricos de las ejecuciones. La calibración del gemelo sigue pendiente de CP-08.

## Recorrido disponible

- **Resumen:** equipo, servicio y modelo seleccionables; señales actuales; selección de una ejecución y ventanas históricas. Permite llegar al detalle de sus peticiones, su actividad y el estado del gemelo.
- **Servicio:** modelo, revisión, contexto, versiones fijadas y perfiles de una/cuatro secuencias. Distingue perfiles aptos para ensayos de piloto de perfiles calibrados. Muestra el perfil efectivo solo cuando hay evidencia suficiente.
- **Experimentos:** conserva preparación, inicio, seguimiento y parada de CP-06. Añade gráfica y tabla de ventanas, filtros de intervalo, lista de ejecuciones por estado/perfil/fechas y peticiones paginadas por estado, con el registro original desplegable.
- **Actividad:** historial por ejecución o global, filtrado por acción, identificador exacto del operador y fechas; paginación y enlaces a la ejecución.
- **Gemelo:** permanece explícitamente pendiente de calibración. No se muestran escenarios ni recomendaciones calculadas sin un modelo validado.

Los enlaces entre secciones mantienen `id`, `from_s` y `to_s`. Las fechas de los formularios son locales y se convierten a UTC para consultar. Las fechas mostradas incluyen la zona horaria. Los filtros particulares de cada lista y su página no se trasladan a otras secciones.

## Estado actual y evidencia

`GET /api/v1/observation` lee la selección versionada y consulta `/v1/models` y `/metrics` del motor local. Exige identidad `twin-pilot`, ruta del modelo y contexto coincidentes. Una serie única del modelo debe tener un valor finito no negativo; KV debe estar entre cero y uno. Series ausentes, ambiguas, inválidas o sin identidad verificada producen `null` con calidad y motivo, nunca un cero inventado.

| Señal | Fuente del motor | Unidad API / interfaz |
|---|---|---|
| En ejecución | `vllm:num_requests_running` | solicitudes |
| En cola | `vllm:num_requests_waiting` | solicitudes |
| Caché KV | `vllm:kv_cache_usage_perc` | proporción / porcentaje |

El perfil efectivo requiere una ejecución activa en calentamiento, replay o drenaje, reserva ocupada, manifiesto de arranque ligado al hash de la selección e identidad del modelo accesible. Además, el motor que sirve en ese momento tiene que declarar al arrancar el `max_num_seqs`, el lote y el contexto del perfil. En los ensayos registrados antes de guardar esa declaración, los mismos argumentos se comprueban en el comando de lanzamiento. Si alguno no coincide, la observación no da perfil efectivo e indica qué argumento difiere. El resto de parámetros del planificador no se inspecciona. Un motor ajeno o una operación pendiente de reconciliación no acredita un perfil efectivo. Las versiones mostradas proceden de la selección validada del piloto, no de una inspección remota de paquetes.

La web consulta cada cinco segundos y muestra instante, antigüedad y caducidad a los quince segundos. Una lectura fallida conserva el último dato, lo etiqueta como desconectado y deja de confirmar el perfil. También marca observaciones antiguas aunque la respuesta HTTP sea correcta. Cambiar de recurso cancela la lectura anterior. El estado general de la API indica `inference: managed`; la disponibilidad se consulta en observación.

## Resultados y filtros

| Ruta interna protegida | Lectura |
|---|---|
| `/experiments` | Estado, perfil, inicio inclusivo y final exclusivo; cursor y límite |
| `/experiments/{id}/windows` | Ventanas originales que se solapan con `[from_s,to_s)` |
| `/experiments/{id}/requests` | Registros por estado e intervalo, límite y cursor |
| `/experiments/{id}/requests/{source_row}` | Registro original de una petición |
| `/activity` | Ejecución, acción, actor, fechas, límite y cursor |

Todas cuelgan de `/api/v1`, exigen secreto interno y actor. Next.js comprueba sesión y permiso y aporta el actor desde Better Auth. La lista permitida del proxy limita los recursos accesibles. Las lecturas usan `no-store`. OpenAPI y tipos derivados registran las rutas.

La paginación usa secuencia descendente, máximo 200 elementos (20 en la interfaz), y cursores vinculados a los filtros normalizados. SQL usa parámetros. Un cursor de otra consulta, fechas sin zona horaria o intervalos invertidos se rechazan.

El intervalo de peticiones usa el instante real de envío respecto al origen del replay: `sent_ns - scheduled_ns + scheduled_offset_ns`. Para una petición no enviada conserva el offset planificado. Los registros sin tiempo, si existieran de una importación antigua, permanecen en la consulta sin intervalo; no se inventa un instante para filtrarlos.

Las ventanas se leen del resumen persistido; el filtro no recorta ni recalcula una ventana. Durante una ejecución se espera su cierre y resolución, evitando agregar únicamente las peticiones que terminaron antes. Una ejecución terminal sin resumen se identifica como tal y conserva acceso a los registros y al motivo disponibles.

El gráfico muestra **P95 observado**. La tabla conserva por separado P95 de ventana cerrada, rendimiento por ventana de finalización, tamaño de muestra, fallos, ausencia de primera salida, estado y motivos de no evaluabilidad. Un valor cerrado no garantiza suficiencia para evaluar. Las ventanas provisionales no reciben una tasa de ventana completa; `—` significa dato ausente. La referencia de 800 ms sigue siendo un objetivo inicial, no un SLO demostrado.

## Validación

Evidencia numérica resumida en [observation-results.json](resultados/observation-results.json). Los archivos detallados y capturas permanecen en `.local/evidence/cp07/`; ejecuciones y SQLite en `storage/experiments/`, fuera de Git.

- **124 pruebas Python:** señales ausentes, cero real, identidad, series ambiguas, reserva/perfil, ventanas inalteradas, ejecución terminal sin resumen, filtros, cursores y controles de acceso, además de la regresión previa.
- **12 pruebas Playwright estándar:** acceso, sesión, navegación por teclado, origen y actor, operaciones existentes, cifras de ventanas, paginación, registro original, filtros, conservación de contexto, desconexión y antigüedad. Usan SQLite aislado y datos de prueba, sin iniciar inferencia.
- **Dos recorridos nativos explícitos:** contraste API–SQLite–archivos originales y arranque corto con señales reales. Tras ajustar el mensaje terminal se repitió solo la auditoría de lectura, incluyendo la quinta ejecución.
- **Revisión visual y accesibilidad:** capturas de Resumen, Servicio en vivo y resultados en escritorio/móvil; axe sin violaciones en recorridos comprobados, sin desbordamiento horizontal de página. Las tablas anchas, el historial y el registro desplegado admiten desplazamiento con teclado.
- **Entorno:** lock, Ruff, formato Python, OpenAPI, generación de tipos, TypeScript y build de producción comprobados. No se instalaron dependencias ni se descargaron modelos o trazas.

El ensayo completo previo `03785c8a-16fa-451a-b4f2-d75435eae021` conserva 82 peticiones y P95 observado **20463,467917 ms**. La interfaz lo redondea a **20.463,468 ms**; la API mantiene el valor original. Su ventana de 300 s es provisional y tiene menos de 100 envíos: no sirve para calibración.

El ensayo de observación `28918eed-f056-452b-8baa-acc1ec22eb29` confirmó identidad, perfil serial y tres señales verificadas con web/Python/Prometheus funcionando. Se detuvo tras una petición completada: conserva 81 no enviadas, drenaje confirmado y puerto liberado. Los contadores de carga completa no coinciden por esa parada anticipada; el resultado queda inválido y no evaluable. No es una medición de capacidad ni una nueva comparación de perfiles.

Durante el desarrollo se corrigieron una constante importada desde una frontera de cliente al servidor, el acceso por teclado a un historial desplazable y el mensaje de ejecuciones interrumpidas sin ventanas. Las primeras ejecuciones fallidas de pruebas se conservan en el diario local; los resultados anteriores corresponden a la versión corregida.

## Reproducción

```sh
uv run --locked python scripts/check.py
pnpm --dir web format:check
pnpm --dir web test:e2e
```

La validación nativa exige la aplicación local y el operador ya configurados; el segundo caso inicia y detiene un experimento real:

```sh
pnpm --dir web exec playwright test --config playwright.native.config.ts observation.native.ts
```

Para auditar únicamente los registros existentes, añadir `--grep 'persisted observations'`. La prueba conserva el ensayo completo conocido de CP-06 como referencia local; no es una prueba portable sobre una instalación vacía. No registra contraseñas ni las incorpora a las capturas.

## Límites y siguiente checkpoint

CP-07 integra observación y resultados. No amplía el contexto, modifica las exclusiones, declara perfiles calibrados ni habilita cambios de configuración fuera del coordinador. El estado vivo se observa por sondeo y puede cambiar entre consultas. La selección inicial de Resumen ofrece las veinte ejecuciones recientes; las anteriores se abren desde la lista paginada de Experimentos y conservan su ID.

CP-08 debe diseñar una campaña con repeticiones, carga controlada y ventanas suficientes, calibrar ambos perfiles y delimitar el dominio de predicción. Se mantienen los conjuntos de ajuste y test reservados y los límites de memoria/admisión existentes.
