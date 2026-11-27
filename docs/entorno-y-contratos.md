# Entorno y contratos de integración

**CP-01 · 11 de noviembre de 2026.** Esta base prepara los servicios y el contrato de comunicación. El acceso de operadores de CP-02 está descrito en [diseño y acceso](diseno-y-acceso.md); la instalación nativa y los ensayos de generación de CP-03 están registrados en [piloto de inferencia](piloto-inferencia.md).

## Versiones y compatibilidad

| Componente | Versión fijada | Fundamento |
|---|---|---|
| Node / pnpm | 24.21.0 / 10.30.3 | Versiones locales; Node supera el mínimo 20.9 de Next.js. |
| Next.js / React / React DOM | 16.4.6 / 19.3.1 / 19.3.1 | Paquetes estables publicados, rangos de pares compatibles. App Router y TypeScript. |
| Better Auth | 1.7.20 | Declara soporte de Next 16 y React 19. Sesiones, SQLite y autorización incorporados en CP-02; ver diseño y acceso. |
| TypeScript / openapi-typescript | 5.9.3 / 7.13.0 | El generador declara TypeScript 5; se mantiene esa versión en vez de actualizar a 7. |
| Python / uv | 3.12.5 arm64 / 0.11.13 | Intérprete local; compatible con los requisitos de las dependencias y con las ruedas Metal seleccionadas. |
| FastAPI / Uvicorn / Pydantic | 0.162.4 / 0.54.0 / 2.14.3 | API HTTP, servidor ASGI y validación de esquemas. Requieren Python >=3.10. |
| prometheus-client / Prometheus | 0.26.0 / 3.16.0 | Cliente Python y binario oficial darwin-arm64, con SHA-256 fijado. |
| vLLM core / vLLM-Metal | 0.29.0+cpu / 0.29.0 | Pareja declarada por el tag del plugin; ruedas CPython 3.12 arm64. Metal activo y generación comprobada en CP-03; dependencias en `config/inference.lock`. |

Las dependencias directas tienen versiones exactas; `uv.lock` y `web/pnpm-lock.yaml` fijan las transitivas. `.python-version`, `.nvmrc`, `web/package.json` y `config/runtime-versions.json` registran herramientas y artefactos. `uv sync --locked` y `pnpm install --frozen-lockfile` deben fallar si los manifiestos no coinciden con sus locks.

El motor tiene un entorno independiente en `.local/venvs/inference`, con conexión local en el puerto 8000. La rueda Metal requiere macOS >=15 y Python 3.12 arm64; el equipo inventariado cumple esos requisitos. El archivo de versiones conserva URLs y SHA-256 publicados de core/plugin. El instalador upstream selecciona versiones dinámicamente y `pip install vllm-metal` no es la vía admitida; `scripts/setup_inference.py` instala los artefactos fijados y sincroniza `config/inference.lock`. MLX 0.32.1 y la selección efectiva de Metal se comprobaron en ejecución. Transformers está fijado en 5.14.0 porque 5.22.2 hizo fallar el registro del plugin. Los tres snapshots candidatos están descargados y verificados; las medidas y limitaciones están en el piloto.

Fuentes consultadas: [instalación Next.js](https://nextjs.org/docs/app/getting-started/installation), [Better Auth](https://better-auth.com/docs/installation), [metadatos del generador](https://registry.npmjs.org/openapi-typescript/7.13.0), [FastAPI](https://pypi.org/pypi/fastapi/0.162.4/json), [locks de uv](https://docs.astral.sh/uv/concepts/projects/sync/), [Prometheus y checksums](https://prometheus.io/download/), [instalación Metal 0.29.0](https://github.com/vllm-project/vllm-metal/blob/v0.29.0/docs/installation.md), [versión core asociada](https://github.com/vllm-project/vllm-metal/blob/v0.29.0/.github/vllm-release-tag.commit).

## Estructura y preparación

- `web/`: Next.js, tipos generados y cliente interno solo de servidor.
- `backend/twin/`: API y contratos Pydantic. `.venv/` contiene exclusivamente backend y herramientas de pruebas.
- `contracts/openapi.json`: rutas HTTP implementadas y esquemas de dominio previstos, identificados con `x-implementation`.
- `config/`: versiones y configuración pública de Prometheus.
- `scripts/`: preparación local, exportación de contratos, comprobaciones y supervisor.

Desde la raíz, con las versiones de herramientas indicadas:

```sh
uv sync --locked
pnpm --dir web install --frozen-lockfile
python3 scripts/setup.py
pnpm --dir web auth migrate
uv run python scripts/check.py
python3 scripts/stack.py --smoke
python3 scripts/stack.py
```

`setup.py` descarga y comprueba Prometheus, lo extrae en `.local/tools/`, crea `.env` con secretos aleatorios si todavía no existe, prepara las carpetas persistentes y valida la configuración con `promtool`. No modifica instalaciones globales ni reemplaza un `.env` existente. Si cambia el token interno, volver a ejecutar setup para sincronizar el archivo de credenciales de Prometheus.

`check.py` revisa contratos, formato, pruebas y compilación. `stack.py` ejecuta el build de producción ya creado: web en `127.0.0.1:3000`, Python en `127.0.0.1:8001` y Prometheus en `127.0.0.1:9090`. Usa un bloqueo por proyecto y rechaza puertos ocupados. Ctrl-C o SIGTERM detienen sus procesos; si un servicio cae, el supervisor detiene el resto. Los logs quedan en `logs/stack-*.log`. No instala un servicio de inicio automático.

`--smoke` comprueba autenticación interna, web→Python, scrape real, rechazo de arranque duplicado y respuesta web 503 al detener Python; termina verificando la liberación de puertos. No ejecuta inferencia ni representa una prueba del gemelo.

## Contrato HTTP v1

El navegador accederá a Next.js. Las llamadas de producto a Python requerirán sesión y operador autorizado validados por Next.js, más `Authorization: Bearer <TWIN_INTERNAL_TOKEN>` hacia Python. La identidad `X-Actor-ID` procederá de la sesión, nunca de un campo proporcionado por el navegador. El secreto no usa prefijo `NEXT_PUBLIC_`, no aparece en las respuestas y el módulo cliente interno lleva `server-only`.

### Disponible en CP-01

| Servicio y ruta | Protección | Resultado |
|---|---|---|
| Python `GET /healthz` | Salud mínima local | 200, `{"status":"ok"}`; acredita proceso, no motor. |
| Python `GET /api/v1/system` | Bearer interno | Versión de API, salud y `inference: not_configured`. |
| Python `GET /metrics` | Bearer interno | `twin_backend_up`; ninguna métrica sintética de inferencia. |
| Next.js `GET /api/health` | Salud mínima local | 200 si responde Python con el contrato esperado; 503 si falla o no autoriza. No devuelve información del activo. |

OpenAPI se exporta desde código; no se publica un endpoint de documentación en el backend. La base inicial de CP-01 solo tenía preparación y salud. CP-02 incorpora las páginas protegidas, `/api/session` y `/api/system`, descritas en [diseño y acceso](diseno-y-acceso.md).

### Rutas de dominio por fase

CP-06 implementa preparación revisada, experimentos, operaciones y actividad por ID. El [contrato de coordinación](coordinacion-experimentos.md) concreta entradas, estados y persistencia; OpenAPI contiene las rutas disponibles. CP-07 añade las ventanas, CP-09 los escenarios, CP-10 los cambios de perfil y CP-11 las previsiones de próxima ventana.

| Método y ruta interna | Entrada / respuesta | Checkpoint |
|---|---|---|
| `POST /api/v1/loads/preview` | nombre de segmento admitido → ID de revisión, manifiesto/hash | CP-06 implementado |
| `POST /api/v1/experiments` | ID de revisión, perfil, ritmo, hash de exclusiones; actor/clave → 202 + `Operation` | CP-06 implementado |
| `GET /api/v1/experiments` | `limit`, `cursor` → `items`, `next_cursor` | CP-06 implementado |
| `GET /api/v1/experiments/{id}` | UUID → manifiesto, estado y progreso | CP-06 implementado |
| `POST /api/v1/experiments/{id}/stop` | actor y clave → operación de parada | CP-06 implementado |
| `GET /api/v1/experiments/{id}/requests` | cursor → eventos fieles de CP-05; adaptación de vistas pendiente | CP-06 implementado |
| `GET /api/v1/experiments/{id}/windows` | intervalo → `WindowResult` | CP-07 implementado |
| `GET /api/v1/experiments/{id}/forecasts` | UUID → previsiones causales emitidas en fronteras de ventana | CP-11 implementado |
| `GET /api/v1/scenarios/sources` | → cargas registradas compatibles con la referencia | CP-09 implementado |
| `POST /api/v1/scenarios` | carga registrada, cambio de llegadas, horizonte y perfil actual → estimación por perfil, evaluabilidad y recomendación | CP-09 implementado |
| `GET /api/v1/scenarios`, `GET /api/v1/scenarios/{id}` | `limit` o UUID → escenarios guardados y vigencia | CP-09 implementado |
| `POST /api/v1/profile-changes` | experimento, perfil, escenario o previsión opcional, actor y clave → 202 + `Operation` | CP-10 implementado; previsión en CP-11 |
| `GET /api/v1/profile-changes`, `GET /api/v1/profile-changes/{id}` | experimento opcional, `limit` o UUID → cambios con fases, resultado y evaluación | CP-10 implementado |
| `GET /api/v1/operations/{id}` | UUID → `Operation` | CP-06 implementado; cambios de perfil desde CP-10 |
| `GET /api/v1/activity` | ejecución opcional y cursor → página de eventos | CP-06 implementado; filtros/vista global en CP-07 |

### Reglas comunes

- IDs de recursos y claves de operación: UUID. `Idempotency-Key` obligatorio para mutaciones largas. Un 202 confirma aceptación persistida; el estado se consulta por ID.
- Idempotencia prevista: índice por actor, tipo de operación y clave, conservado en disco. La misma clave y parámetros normalizados devuelve el mismo recurso; parámetros distintos con la misma clave producen 409 `idempotency_conflict`. Consultar la clave antes de rechazar por ocupación. Una repetición intencionada del ensayo usa otra clave. La persistencia y exclusión concurrente están implementadas en CP-06.
- Paginación: `limit=50`, rango 1–200; cursor opaco de hasta 512 caracteres; orden estable por fecha e ID. `next_cursor=null` indica fin. Rechazar cursor incompatible con los filtros; no devolver todo el historial al navegador.
- Errores JSON: `code`, `message`, `request_id`; correlación mediante `X-Request-ID`. 401 para secreto ausente/incorrecto, 403 para operador sin permiso (CP-02), 404 para recurso/ruta inexistente, 409 para conflicto, 422 para parámetros inválidos, 503 para servicio no disponible. Nunca reflejar secretos o el cuerpo de entrada en mensajes de validación.
- Tiempos de correlación: RFC 3339 con zona, normalizados a UTC al persistir. Duraciones desde reloj monotónico, en milisegundos; horizontes/ventanas en segundos. Tasas de solicitudes/s y tokens/s separadas. No derivar TTFT restando relojes de procesos distintos.
- `Signal` conserva fuente, unidad, fecha, valor anulable y calidad. Cero válido es distinto de dato ausente; los estados no válidos requieren motivo. `WindowResult` exige ventana definitiva, muestras y mediciones para ser evaluable; los criterios experimentales adicionales siguen en el contrato de medición.
- Experimento previsto: `accepted → running → draining → completed`; detener añade `stopping`. Un timeout cliente puede dejar `awaiting_reconciliation`. Cambio previsto: `accepted → draining → restarting` si procede `→ verifying → warming → completed`. `failed`, `cancelled` e `interrupted` conservan motivo y fases. El enum compartido define vocabulario; las transiciones legales se implementan y prueban con cada coordinador, no quedan validadas por aceptar un string.
- `completed` para un cambio exige perfil efectivo verificado y calentado. La evaluación posterior es un resultado enlazado, puede seguir pendiente o no evaluable. Reiniciar el backend no convierte una operación inconclusa en completada.

## Persistencia y evidencias

| Ruta ignorada | Contenido y fase |
|---|---|
| `.env` | Secretos y configuración local; permisos 0600 al crear. |
| `.local/runtime/` | Token de scrape y bloqueo del supervisor, sin operaciones de negocio. |
| `.local/tools/`, `.local/downloads/` | Prometheus y archivo de distribución verificado. |
| `storage/prometheus/` | TSDB real; retención 7 días o 1 GB, lo que se alcance antes. |
| `storage/auth.sqlite` | Usuarios, cuentas, sesiones, límites de frecuencia y operadores autorizados desde CP-02. |
| `storage/experiments/experiments.sqlite` | Operaciones, experimentos, revisiones de carga, eventos y actividad desde CP-06. |
| `storage/scenarios/{uuid}.json` | Escenario, supuestos, versión de la referencia, estimaciones y recomendación desde CP-09. |
| Tabla `changes` en SQLite | Cambios de perfil con actor, escenario o previsión, perfiles anterior/nuevo, fases, tiempos y evaluación posterior desde CP-10. |
| `storage/experiments/runs/{uuid}/` | Manifiesto y agregados en `run.json`, peticiones en `events.jsonl`, previsiones en `forecasts.jsonl` y recursos/métricas/snapshots desde CP-06. |
| `storage/evaluations/cp11/` | Informe único `report.json` y filas evaluadas `rows.json` del test final de CP-11. |
| Tabla `activity` en SQLite | Historial transaccional de acciones, fases, actor y rechazos; sustituye el archivo JSONL propuesto. |
| `data/`, `models/` | Trazas y derivados preparados en CP-04; pesos y manifiestos locales de candidatos verificados en CP-03. |

Los esquemas llevan versión cuando corresponde. Los manifiestos futuros se escribirán atómicamente y los eventos se añadirán sin reescribir el historial; el coordinador reconciliará operaciones interrumpidas antes de admitir nuevas acciones. CP-01 incorporó Prometheus y configuración; CP-02 añadió autenticación y CP-06 incorpora el almacén transaccional de experimentos. Sus pruebas están descritas en el contrato de coordinación.

Las decisiones, dependencias y contratos se versionan. El Walkthrough y las evidencias locales conservan comandos, resultados y estado del commit; no forman parte de Git.
