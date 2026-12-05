# Coordinación y persistencia de experimentos

**CP-06 · Validado el 12 de noviembre de 2026.** Esta fase conecta la preparación revisada y el replay con la aplicación. La campaña de calibración y las vistas completas de observación siguen en CP-07/08.

## Recorrido implementado

En **Experimentos**, un operador revisa `calibration-smoke`, consulta sus 82 peticiones compatibles y sus 50 exclusiones por contexto, elige perfil y ritmo y confirma la selección. Preparar crea una revisión persistida del manifiesto con su hash y actor; no vuelve a descargar ni recorrer el CSV completo. Esta primera integración admitía el segmento de calibración validado en CP-04; desde CP-10 también se pueden elegir las cargas de calibración y ajuste de la campaña, y desde CP-11 las dos cargas de test de la política en vivo. Los intervalos arbitrarios no están habilitados.

Iniciar envía un UUID como clave idempotente. El servidor obtiene el actor de la sesión Better Auth y comprueba su permiso; ignora cualquier identidad propuesta por el navegador. Python exige además el secreto interno. Las mutaciones web requieren el origen de la aplicación y todas las respuestas evitan caché. Una respuesta 202 identifica una operación persistida; no afirma que el modelo esté listo.

La pantalla consulta la ejecución por ID, muestra fase y registros guardados y permite detener nuevas admisiones. Los IDs permanecen en la URL. Una solicitud cuyo resultado HTTP se desconoce conserva clave y parámetros en `sessionStorage`, incluso al recargar esa pestaña. Reintentar utiliza esa misma clave. Un rechazo definitivo libera el formulario; un fallo de conexión mantiene la solicitud pendiente. La parada también conserva su clave. Los datos duraderos proceden de SQLite, no del estado del navegador.

## Admisión e idempotencia

SQLite usa WAL, `synchronous=FULL` y transacciones `BEGIN IMMEDIATE`. La clave es única por actor y tipo de operación. Repetir clave y parámetros devuelve el mismo recurso antes de comprobar ocupación; cambiarlos con la misma clave devuelve 409. Un índice parcial impide dos experimentos activos, incluidos los pendientes de reconciliación. No hay cola implícita de ejecuciones.

Un bloqueo de archivo reserva el motor en todo el host del proyecto. El coordinador abre el descriptor antes de lanzar el trabajador y se lo transmite al proceso hijo. Cerrar la copia del coordinador no libera la reserva del trabajador. El replay CLI utiliza la misma reserva. Si el puerto ya está ocupado por otro proceso, se rechaza el inicio sin detenerlo. Los scripts de piloto anteriores son herramientas de diagnóstico y no deben ejecutarse en paralelo con experimentos coordinados.

El proceso de trabajo ejecuta el runner de CP-05 fuera del ciclo HTTP y conserva sus límites: 32 peticiones activas, 180 segundos por petición, 20/100 ms de retraso de envío y guardias de memoria. Se valida de nuevo el manifiesto, modelo y configuración antes de arrancar. Cada petición terminal se añade a SQLite y al artefacto local; modificar un evento ya registrado se rechaza.

## Parada y recuperación

```mermaid
stateDiagram-v2
    [*] --> accepted: admisión persistida
    accepted --> running: trabajador arranca
    running --> stopping: operador solicita parada
    stopping --> draining: terminan las admisiones
    running --> draining: calendario terminado
    draining --> completed: replay y liberación verificados
    draining --> cancelled: parada solicitada y motor liberado
    draining --> failed: replay o verificación inválidos
    accepted --> interrupted: trabajador ausente y puerto libre
    running --> awaiting_reconciliation: trabajador ausente y puerto ocupado
    awaiting_reconciliation --> interrupted: puerto verificado libre
```

El campo `phase` distingue preparación, arranque, calentamiento, replay y drenaje. Una parada durante esas fases se conserva y no vuelve a presentarse como una ejecución normal. La comprobación de parada ocurre cada segundo; deja de admitir al observar la señal y permite resolver las ya enviadas. No se considera libre el motor por el mero vencimiento de un timeout cliente.

Un reinicio de la API no detiene el proceso de trabajo: conserva reserva, registros y señal de parada en disco. La nueva API recupera las consultas y el control de esa misma ejecución. No vuelve a lanzar operaciones aceptadas automáticamente.

Si falta el trabajador, el coordinador intenta adquirir la reserva y comprueba el puerto. Con el puerto libre marca la ejecución interrumpida; si sigue ocupado mantiene `awaiting_reconciliation` y bloquea nuevas admisiones. No mata un PID conservado que podría haber sido reutilizado. La liberación se comprueba de nuevo cada segundo. Un proceso ajeno o huérfano requiere identificarlo y resolverlo localmente; la aplicación no lo detiene a ciegas.

## Datos y contratos

| Archivo o recurso | Contenido |
|---|---|
| `storage/experiments/experiments.sqlite` | Revisiones de cargas, experimentos, claves/operaciones, eventos de petición y actividad. Esquema versión 1. |
| `storage/experiments/runs/{id}/` | `run.json`, eventos, prompts, recursos, métricas y snapshots del replay. |
| `storage/experiments/logs/{id}.log` | Salida del proceso de trabajo. |
| `.local/runtime/inference-job.lock` | Reserva del motor; la existencia del archivo no significa que esté bloqueado. |
| `storage/experiments/coordinator.lock` | Impide dos coordinadores sobre el mismo almacén. |

Todos quedan fuera de Git. La base de autenticación `storage/auth.sqlite` se conserva separada. `TWIN_EXPERIMENT_STORAGE` permite aislar pruebas; no cambia la reserva global del motor.

Se implementan las rutas internas `/api/v1/loads/preview`, `/experiments`, `/experiments/{id}`, `/experiments/{id}/stop`, `/operations/{id}`, `/experiments/{id}/requests` y `/activity`. Next.js publica los equivalentes bajo `/api/`, con autorización en cada llamada. OpenAPI y los tipos TypeScript se generan desde Python.

Preparación recibe el nombre del segmento admitido; inicio recibe ID de revisión, perfil, multiplicador y hash de exclusiones aceptadas. Esto concreta el `LoadSpec` propuesto: una carga revisada se referencia por ID, evitando que sus parámetros cambien entre confirmar e iniciar. La parada es una operación `experiment_stop` distinta de la ejecución original. Su finalización se consulta por ID; el experimento conserva su propio resultado.

Las listas tienen límite 1–200, cursores opacos y orden de inserción estable. Los cursores están ligados al tipo de lista y al filtro de ejecución. Los eventos de petición devuelven los campos fieles de CP-05, incluidos `not_sent` y `cancelled`; el antiguo `RequestEvent` de diseño sigue reservado para adaptar las vistas de CP-07. El detalle conserva el resumen y las ventanas calculadas; el endpoint dedicado de ventanas aún no está implementado.

Las fases automáticas conservan el actor que inició el ensayo; una petición de parada registra a quien la solicitó. Los conflictos y las peticiones inválidas de un actor autorizado quedan registrados sin reflejar cuerpos o secretos. La pantalla muestra actividad de la ejecución; la vista global con filtros corresponde a CP-07.

## Validación

Pasan **117 pruebas Python, 10 de navegador y el recorrido nativo**, además de Ruff, formato, contratos, TypeScript y build. La cobertura incluye idempotencia concurrente, rollback, eventos inmutables, paginación, permisos, origen, recuperación, reintento tras recargar y rechazo definitivo. Se revisaron capturas de escritorio y móvil y no se detectaron violaciones en las comprobaciones de accesibilidad.

Los [resultados estructurados](resultados/experiment-coordination-results.json) conservan cuatro intentos:

| Ejecución | Resultado | Evidencia |
|---|---|---|
| `250568ff…` | Fallida por protección de memoria | 60 completas, 3 incompletas y 19 no enviadas; swap +1539,94 MiB, por encima de1536. Motor detenido y puerto libre. |
| `03785c8a…` | Completa y verificada | 82/82, 63860 tokens de entrada y3478 de salida; P95 emisión1,33 ms, máximo1,53 ms; swap +521,44 MiB. |
| `d7039b9e…` | Arranque fallido, reconciliado como interrumpido | Sin peticiones. La comprobación confundió TIME_WAIT con un listener activo; corregida usando la misma sonda SO_REUSEADDR que el coordinador y cubierta con sockets reales. |
| `f92fb1da…` | Detenida tras reiniciar el stack | 4 completas y78 no enviadas; mismo experimento tras reiniciar API/web/Prometheus, parada idempotente, drenaje y liberación comprobados. |

El recorrido final retomó por su ID el ensayo completo ya validado y ejecutó una nueva parada después de la corrección de arranque; no se volvió a enviar la carga completa con su misma clave. El primer ensayo fallido y el arranque fallido permanecen en el historial. No se ampliaron los límites de seguridad para obtener un resultado favorable.

La auditoría independiente comprobó integridad SQLite, igualdad de sus eventos con JSONL y `run.json`, longitudes/uso, contadores brutos del motor, un único inicio aceptado por ejecución y persistencia de actor/fases. El resultado completo tardó259,44 segundos para una carga planificada de250; su P95 de TTFT fue20,46 segundos. La parada es un resultado parcial e inválido para calibración. Ninguna ventana alcanza la muestra suficiente de100 envíos/300 segundos.

### Repetir las comprobaciones

Las pruebas habituales usan bases temporales y no arrancan inferencia:

```sh
uv run --locked pytest -q
pnpm --dir web build
pnpm --dir web test:e2e
```

Para la prueba nativa, primero detener el supervisor anterior de forma ordenada. En una terminal, ejecutar el supervisor de validación, que solo controla los procesos que inicia:

```sh
uv run --locked python scripts/experiment_validation_stack.py
```

En otra terminal:

```sh
pnpm --dir web exec playwright test --config playwright.native.config.ts
```

Requiere las trazas/modelo preparados y el operador local de CP-02. Lee la contraseña local sin imprimirla; no captura trazas del navegador que contengan credenciales. El marcador local de reinicio está en `.local/evidence/cp06/`; no existe una ruta HTTP para reiniciar procesos. Las pruebas nativas crean experimentos reales persistidos y pueden activar las mismas guardias que cualquier ejecución.

Fuentes de implementación: [ciclo de vida de FastAPI](https://fastapi.tiangolo.com/advanced/events/), [Route Handlers de Next.js](https://nextjs.org/docs/app/api-reference/file-conventions/route) y [transacciones de SQLite](https://www.sqlite.org/lang_transaction.html). Las garantías del coordinador se verifican con pruebas propias; estas referencias no acreditan por sí mismas los ensayos locales.
