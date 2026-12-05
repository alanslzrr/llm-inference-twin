# Reproducción y entrega · CP-12

Este bloque cierra el proyecto con lo necesario para levantar la aplicación desde cero, guardar y restaurar su estado local, recuperarse de un fallo y recorrer la demostración completa. También recoge la comprobación de reconstrucción limpia y la trazabilidad de los doce requisitos (`RF-01` a `RF-12`).

## Instalación desde cero

El entorno nativo requiere un Mac con Apple Silicon, macOS 15 o superior y las versiones fijadas en [runtime-versions.json](../../config/runtime-versions.json): Python 3.12.5 arm64, `uv` 0.11.13, Node 24.21.0 y `pnpm` 10.30.3. Todas las pruebas con el motor local se han ejecutado en un MacBook Pro M4 Pro con 24 GB de memoria unificada.

Para preparar la aplicación, el acceso de operadores y las comprobaciones base desde la raíz del repositorio:

```sh
uv sync --locked
pnpm --dir web install --frozen-lockfile
python3 scripts/setup.py
pnpm --dir web auth migrate
pnpm --dir web auth create operador@twin.local "Operador"
uv run --locked python scripts/check.py
python3 scripts/stack.py --smoke
```

`setup.py` descarga Prometheus 3.16.0, comprueba su SHA-256, crea `.env` con permisos `0600` si todavía no existe, sincroniza el token interno de scrape en `.local/runtime/metrics-token` y valida `config/prometheus.yml` con `promtool`. `auth create` registra el primer operador y guarda sus credenciales en `.local/operator-initial.txt` (`0600`), manteniendo cerrado el registro público.

Si además se van a ejecutar experimentos nativos contra el motor local, hace falta preparar su entorno aislado, los pesos fijados y las trazas de Azure:

```sh
python3 scripts/setup_inference.py
uv run --locked python scripts/download_models.py qwen3-8b
uv run --locked python scripts/download_trace.py
uv run --locked python scripts/prepare_traces.py --output data/prepared/azure-conversation-cp04-v1
```

`setup_inference.py` crea `.local/venvs/inference` desde `config/inference.lock` y comprueba que `vllm_metal` se activa sobre MLX. `download_models.py` verifica por SHA-256 el snapshot de [inference-selection.json](../../config/inference-selection.json) (`mlx-community/Qwen3-8B-4bit`). `download_trace.py` y `prepare_traces.py` comprueban Conversation 2024 y generan las cargas deterministas con sus manifiestos de exclusiones; las campañas completas de calibración y test se preparan con `scripts/campaign.py prepare`.

## Arranque y parada

Con la aplicación ya compilada (`scripts/check.py` o `pnpm --dir web build`), el supervisor levanta los tres servicios en loopback:

```sh
python3 scripts/stack.py
```

Next.js queda en `http://127.0.0.1:3000`, la API Python en `http://127.0.0.1:8001` y Prometheus en `http://127.0.0.1:9090`, con registros en `logs/stack-*.log`. El supervisor usa `.local/runtime/stack.lock` para impedir arranques duplicados y rechaza puertos ocupados sin detener procesos ajenos. `Ctrl-C` o `SIGTERM` detienen sus tres grupos de procesos y comprueban que los puertos queden libres; si uno de los servicios cae, el supervisor para el resto.

El asistente de consulta va aparte, en un contenedor que solo usa CPU:

```sh
docker compose -f docker/asistente.compose.yaml up -d
```

Sirve Qwen3.5-2B (GGUF `Q4_K_M`) con llama.cpp en `127.0.0.1:8090`, limitado a dos núcleos y 3 GB de memoria, así que no compite con el motor por la GPU. La primera vez descarga el modelo en el volumen `modelos`. La API lo busca en esa dirección, que se puede cambiar con `TWIN_ASSISTANT_URL`; si no responde, el panel lo indica y el resto de la aplicación sigue igual. Mientras hay un ensayo en curso la API rechaza las preguntas, para que el asistente no ocupe CPU durante una medición. `docker compose -f docker/asistente.compose.yaml down` lo detiene y conserva el modelo descargado.

## Cómo se guarda y se restaura el estado

Copiar a mano una base SQLite en modo WAL puede dejarla incompleta o mezclarla con ficheros `-wal` y `-shm` de otro momento. Por eso [backup_state.py](../../scripts/backup_state.py) toma las copias de `storage/auth.sqlite` y `storage/experiments/experiments.sqlite` mediante `sqlite3.backup()` en formato autocontenido y las empaqueta en un `.tar.gz` (`0600`) junto con `storage/calibration/`, `storage/campaigns/`, `storage/evaluations/`, `storage/scenarios/` y `storage/experiments/runs/`. Dentro guarda un `manifest.json` con la fecha UTC, el tamaño y SHA-256 de cada archivo y el recuento de filas por tabla.

El archivo `.env` queda fuera por defecto para no mezclar secretos con datos de estado; si se necesita incluirlo, hay que indicarlo con `--include-env`. Tampoco entran los pesos del modelo, las trazas de Azure ni el TSDB de Prometheus (`storage/prometheus/`, con retención de 7 días o 1 GB), porque se reconstruyen desde sus manifiestos fijados. Tanto la copia como la restauración se niegan a ejecutarse si existe un bloqueo activo en `stack.lock`, `inference-job.lock` o `coordinator.lock`.

```sh
# Detener antes scripts/stack.py y cualquier trabajador activo
uv run --locked python scripts/backup_state.py backup --output /ruta/estado-twin.tar.gz
uv run --locked python scripts/backup_state.py verify /ruta/estado-twin.tar.gz
uv run --locked python scripts/backup_state.py restore /ruta/estado-twin.tar.gz --force
```

Antes de tocar el destino, `restore` comprueba todos los hashes del manifiesto, rechaza rutas inseguras o enlaces simbólicos y exige `--force` si ya hay estado previo. Al restaurar elimina restos `-wal`/`-shm`, aplica permisos `0600` a `storage/auth.sqlite` (y a `.env` si se restauró) y vuelve a pasar `PRAGMA integrity_check` y los recuentos de tablas. Si se restaura junto a un `.env` recién generado por `setup.py`, las cuentas y operadores se conservan pero las sesiones anteriores caducan al cambiar `BETTER_AUTH_SECRET`.

## Recuperación y cuándo hay que revalidar

| Situación | Qué hace el sistema y cómo recuperarlo |
|---|---|
| Puerto ocupado o arranque duplicado | `stack.py` se detiene sin cerrar procesos ajenos; revisar `lsof -iTCP:3000,8000,8001,9090 -sTCP:LISTEN` antes de volver a arrancar. |
| Caída o reinicio de la API durante un ensayo | El trabajador conserva `inference-job.lock` y el ensayo sigue; al levantar de nuevo la API retoma el seguimiento del mismo proceso. |
| Caída del trabajador o corte abrupto | Al arrancar, el coordinador marca experimentos y cambios inconclusos como `interrupted`, conserva los eventos escritos y bloquea nuevas admisiones mientras el puerto `8000` siga ocupado. |
| Cambio de `TWIN_INTERNAL_TOKEN` | Volver a ejecutar `python3 scripts/setup.py` para resincronizar `.local/runtime/metrics-token` y reiniciar el stack. |
| Revocación o alta de un operador | `pnpm --dir web auth revoke` o `grant` actualiza `twin_operator` y elimina al instante las sesiones activas de ese usuario en SQLite. |

La calibración congelada está ligada por SHA-256 en [calibration_status.py](../../backend/twin/calibration_status.py) a `config/inference-selection.json` y a los cinco archivos del modelo (`calibration_features.py`, `calibration_model.py`, `calibration_dataset.py`, `scripts/calibrate_profiles.py` y `config/calibration-reference.json`). Si cambia cualquiera de esos archivos, el modelo, el contexto, la versión de Metal/MLX o el hardware del equipo, Gemelo deja de dar la referencia por válida y hay que repetir calibración, ajuste y evaluación sobre un test independiente nuevo.

## Despliegue de consulta con Docker

En macOS, Docker Desktop ejecuta los contenedores dentro de una máquina virtual Linux sin acceso a la GPU Metal, así que `vLLM-Metal` no puede correr en un contenedor aunque el equipo sea idéntico a este MacBook Pro. El trabajador de experimentos tampoco: lanza el motor desde `.local/venvs/inference` y lee la memoria del host con `sysctl vm.swapusage` y `memory_pressure`, que solo existen en macOS. Por eso el motor y el trabajador siguen siendo nativos, y [compose.yaml](../../compose.yaml) levanta el resto de la aplicación para consultar resultados en cualquier máquina con Docker:

- `web`: la aplicación Next.js con Better Auth, publicada en `127.0.0.1:3000`.
- `api`: el backend Python con `TWIN_READ_ONLY=1`, accesible solo desde la red interna de Compose. Sirve experimentos, ventanas, peticiones, actividad, calibración, previsiones y cambios de perfil registrados, y calcula escenarios sobre la referencia congelada. Rechaza con `409 read_only_deployment` la preparación de cargas, el inicio y la parada de ensayos y los cambios de perfil, y no reserva ni reconcilia el motor.
- `prometheus`: Prometheus 3.16.0 con el scrape autenticado del backend, publicado en `127.0.0.1:9090`.

El estado vive en el volumen `state` y se carga desde una copia de `backup_state.py`, la misma que sirve para restaurar una instalación nativa. En el Mac de origen, con el stack detenido:

```sh
uv run --locked python scripts/backup_state.py backup --output /ruta/estado-twin.tar.gz
```

En la máquina de consulta, desde el repositorio clonado y con un `.env` que contenga `TWIN_INTERNAL_TOKEN` y `BETTER_AUTH_SECRET` (dos valores aleatorios de 64 caracteres hexadecimales, por ejemplo con `openssl rand -hex 32`):

```sh
docker compose build
docker compose run --rm -v /ruta/estado-twin.tar.gz:/backup/estado.tar.gz:ro api \
  python scripts/backup_state.py restore /backup/estado.tar.gz
docker compose up -d
```

La restauración comprueba los hashes y los recuentos de tablas antes de dar el estado por bueno. Las cuentas y los operadores se conservan; si `BETTER_AUTH_SECRET` es distinto del original, las sesiones anteriores caducan. La calibración se sigue verificando por SHA-256 contra el código y la configuración copiados en la imagen, de modo que el Gemelo solo la da por válida si la imagen se construye con los mismos ficheros de calibración que la generaron. `docker compose down` detiene los servicios y conserva los volúmenes. En este mismo Mac, el despliegue de consulta y `scripts/stack.py` usan los puertos 3000 y 9090, así que no pueden estar levantados a la vez.

## Qué se ha comprobado

Para comprobar que el proyecto se reconstruye sin depender del árbol de trabajo, exporté una copia limpia con `git archive HEAD` en un directorio temporal aislado y ejecuté la secuencia completa desde cero: `uv sync --locked`, `pnpm --dir web install --frozen-lockfile`, `python3 scripts/setup.py` (descarga y verificación SHA-256 de Prometheus 3.16.0, creación de `.env` y validación con `promtool`), `pnpm --dir web auth migrate` y `create`, `uv run --locked python scripts/check.py` (215 pruebas de backend, contratos OpenAPI/TypeScript, comprobación de tipos y compilación de Next.js) y `python3 scripts/stack.py --smoke`.

Sobre esa misma copia limpia restauré después una copia real del estado del proyecto (1128 archivos, 41 MB) previamente verificada con `backup_state.py verify`. Con el stack levantado sobre el estado restaurado, los endpoints autenticados devolvieron la calibración congelada como válida (`frozen_for_test`, versión `17bb6f76`), los 69 experimentos, los 7 cambios de perfil, los escenarios y la actividad sin pérdidas, y `pnpm --dir web auth list` mostró al operador restaurado.

En el repositorio principal volvieron a pasar `pnpm --dir web format:check`, la suite simulada `pnpm --dir web test:e2e` (16 pruebas, incluidas navegación por teclado y accesibilidad), la verificación de `.local/venvs/inference` con `vllm_metal` activo y la revisión de los 226 archivos versionados para confirmar que no hay secretos, bases de datos, modelos ni trazas en Git.

Para comprobar el despliegue de consulta, construí las imágenes en este Mac con Docker 29.7.2 y Compose 5.5.0, restauré en el volumen una copia recién generada del estado (1151 archivos y 70 experimentos) y levanté los tres servicios. La web respondió en `/api/health`, Prometheus marcó `twin-backend` como activo y la API devolvió la calibración congelada como válida (`frozen_for_test`, versión `17bb6f76`), los 70 experimentos, los 7 cambios de perfil y los escenarios guardados, con la observación del motor como desconectada y sin ceros. Con la sesión del operador restaurado y a través de la web, consulté experimentos y calibración, calculé un escenario con un 40 % más de llegadas (recomienda pasar a `concurrent`) y el intento de iniciar un ensayo devolvió el mensaje de instalación de consulta. `scripts/check.py` pasó con 218 pruebas de backend, contratos sin cambios y compilación de Next.js.

La instalación nativa completa, con el motor, no la he podido repetir en un segundo Mac por falta de recursos: ni el proyecto ni la universidad disponen de otro equipo Apple Silicon igual a este MacBook Pro M4 Pro o con capacidades equivalentes. El despliegue de consulta cubre en otra máquina todo lo que no depende del motor, y el procedimiento nativo fija las versiones, los hashes y las comprobaciones para repetir la instalación en cualquier Mac con Apple Silicon, macOS 15 o superior y al menos 24 GB de memoria unificada. Si el chip o la memoria difieren de los de este equipo, la aplicación funciona igual, pero las latencias medidas cambian y hay que repetir calibración, ajuste y test antes de usar las predicciones.

## Recorrido de demostración

Con `python3 scripts/stack.py` levantado y un operador autorizado:

1. Entrar en `http://127.0.0.1:3000/acceso` y comprobar la redirección al Resumen (`RF-01`).
2. Revisar en Resumen y Servicio el estado del motor, el modelo fijado (`Qwen3-8B-4bit`), los perfiles `serial` y `concurrent` y la separación entre lecturas actuales e historial (`RF-02`, `RF-03`).
3. En Experimentos, preparar una carga revisada (`calibration-smoke` para una prueba corta, o `tuning-medium` / `test-day2-high-low` para el bucle completo), confirmar sus exclusiones, iniciar el ensayo y seguir su progreso, sus ventanas y el detalle por petición, o detenerlo mediante confirmación (`RF-04`–`RF-07`).
4. En Gemelo, consultar la calibración congelada, calcular un escenario (`+40 %` durante 300 s sobre una carga registrada) y revisar la recomendación o la abstención fuera de dominio (`RF-08`–`RF-10`).
5. Con un experimento reproduciendo carga, confirmar el cambio de perfil desde Gemelo o Servicio (a partir de un escenario o de una previsión en frontera de ventana), seguir drenaje, reinicio verificado y calentamiento, y reconstruir después la decisión y su evaluación en Actividad (`RF-11`, `RF-12`).
6. Sin ningún ensayo en curso, abrir «Pregunta al gemelo» con el botón redondo de la esquina inferior derecha y preguntar qué perfil recomienda o qué pasaría si se duplica la carga; la segunda pregunta calcula y guarda un escenario con el gemelo.

## Trazabilidad de los requisitos

| RF | Requisito | Implementación principal | Pruebas |
|---|---|---|---|
| **RF-01** | Acceder y salir | `web/lib/auth.ts`, `web/lib/auth-core.ts`, `web/lib/access.ts`, `web/app/acceso/page.tsx`, `web/app/sin-permiso/page.tsx`, `web/components/login-form.tsx`, `web/components/logout.tsx`, `web/scripts/auth.ts` | `web/tests/access.spec.ts`, `backend/tests/test_api.py` |
| **RF-02** | Consultar el estado | `web/components/overview.tsx`, `web/components/forecast.tsx`, `web/lib/observation.ts`, `web/app/api/observation/route.ts`, `backend/twin/observation.py`, `backend/twin/forecasts.py` | `web/tests/observation.spec.ts`, `web/tests/forecast.spec.ts`, `web/tests/observation.native.ts`, `backend/tests/test_observation.py`, `backend/tests/test_forecasts.py` |
| **RF-03** | Inspeccionar el activo | `web/components/service.tsx`, `web/components/engine.tsx`, `backend/twin/observation.py`, `config/inference-selection.json`, `scripts/pilot_inference.py`, `scripts/setup_inference.py` | `web/tests/observation.spec.ts`, `web/tests/observation.native.ts`, `backend/tests/test_observation.py`, `backend/tests/test_pilot.py` |
| **RF-04** | Preparar una carga | `web/components/experiments.tsx`, `web/lib/experiment-proxy.ts`, `backend/twin/traces.py`, `backend/twin/trace_preparation.py`, `backend/twin/experiment_coordinator.py`, `scripts/prepare_traces.py` | `web/tests/experiments.spec.ts`, `backend/tests/test_traces.py`, `backend/tests/test_trace_preparation.py`, `backend/tests/test_load_timing.py`, `backend/tests/test_experiment_api.py` |
| **RF-05** | Iniciar un experimento | `web/components/experiments.tsx`, `backend/twin/experiment_api.py`, `backend/twin/experiment_coordinator.py`, `backend/twin/experiment_store.py`, `scripts/experiment_worker.py`, `backend/twin/replay.py` | `web/tests/experiments.spec.ts`, `web/tests/experiments.native.ts`, `backend/tests/test_experiment_coordinator.py`, `backend/tests/test_experiment_store.py`, `backend/tests/test_experiment_worker.py`, `backend/tests/test_replay.py` |
| **RF-06** | Detener la carga | `web/components/experiments.tsx`, `backend/twin/experiment_api.py`, `backend/twin/experiment_coordinator.py`, `scripts/experiment_worker.py`, `scripts/replay_experiment.py` | `web/tests/experiments.spec.ts`, `web/tests/experiments.native.ts`, `backend/tests/test_experiment_coordinator.py`, `backend/tests/test_experiment_worker.py` |
| **RF-07** | Examinar resultados | `web/components/results.tsx`, `backend/twin/observation_queries.py`, `backend/twin/replay_metrics.py`, `backend/twin/replay_stream.py` | `web/tests/observation.spec.ts`, `web/tests/observation.native.ts`, `backend/tests/test_observation.py`, `backend/tests/test_replay_metrics.py`, `backend/tests/test_replay_stream.py` |
| **RF-08** | Contrastar predicciones | `web/components/twin.tsx`, `web/app/api/calibration/route.ts`, `backend/twin/calibration_status.py`, `backend/twin/calibration_model.py`, `backend/twin/calibration_dataset.py`, `backend/twin/final_evaluation.py`, `scripts/calibrate_profiles.py`, `scripts/evaluate_test.py` | `web/tests/calibration.spec.ts`, `web/tests/calibration.native.ts`, `backend/tests/test_calibration.py`, `backend/tests/test_calibration_dataset.py`, `backend/tests/test_calibration_publication.py`, `backend/tests/test_final_evaluation.py` |
| **RF-09** | Calcular un escenario | `web/components/scenarios.tsx`, `backend/twin/scenarios.py`, `backend/twin/experiment_api.py` | `web/tests/scenarios.native.ts`, `backend/tests/test_scenarios.py` |
| **RF-10** | Revisar una recomendación | `web/components/scenarios.tsx`, `web/components/forecast.tsx`, `backend/twin/scenarios.py`, `backend/twin/forecasts.py` | `web/tests/scenarios.native.ts`, `web/tests/forecast.spec.ts`, `backend/tests/test_scenarios.py`, `backend/tests/test_forecasts.py` |
| **RF-11** | Aplicar un perfil | `web/components/profile-change.tsx`, `web/components/service.tsx`, `web/components/scenarios.tsx`, `backend/twin/profile_changes.py`, `backend/twin/replay.py`, `scripts/experiment_worker.py` | `web/tests/profile-change.native.ts`, `web/tests/policy.native.ts`, `web/tests/forecast.spec.ts`, `backend/tests/test_profile_changes.py`, `backend/tests/test_replay.py` |
| **RF-12** | Reconstruir una decisión | `web/components/activity.tsx`, `web/app/api/activity/route.ts`, `backend/twin/experiment_store.py`, `backend/twin/observation_queries.py` | `web/tests/observation.spec.ts`, `web/tests/profile-change.native.ts`, `web/tests/policy.native.ts`, `backend/tests/test_experiment_store.py`, `backend/tests/test_observation.py` |
