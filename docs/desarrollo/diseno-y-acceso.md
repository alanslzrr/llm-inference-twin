# Diseño, acceso y navegación

**CP-02 · 11 de noviembre de 2026.** La aplicación incorpora acceso de operadores y las cinco secciones. Las funciones experimentales se integrarán en sus checkpoints; esta base muestra su estado pendiente sin inventar mediciones.

## Sistema visual

Elegí una interfaz técnica sobria: barra lateral discreta, contenido centrado en escritorio hasta 1440 px sobre blanco y superficies con borde fino. Los componentes viven en `web/components/ui` como código propio del proyecto (botón, insignia, selector, casilla, campos, alerta, diálogo, control segmentado, tabla ordenable, línea temporal, tarjeta de métrica, barra de progreso, sparkline, medidor de ocupación, gráfica de líneas, gráfica de barras, estado vacío y esqueleto). Se apoyan en primitivas Radix para el foco y el teclado, y en Motion para transiciones breves.

| Elemento | Decisión |
|---|---|
| Tipografía | Geist para títulos e Inter para texto, variables y servidas localmente con sus licencias. |
| Color | Escala neutra en OKLCH; texto `--foreground`, secundario y atenuado con contraste mínimo de 4,5:1. |
| Estado | Verde, ámbar y rojo solo para éxito, aviso y error; siempre acompañados de texto. |
| Espaciado y radios | Escala de 4 px; radios de 18 px en controles y 26 px en paneles. |
| Iconos | Lucide, trazo 1,75. |
| Movimiento | Transiciones cortas al pulsar y al cambiar valores. Se respeta movimiento reducido. |

Los textos son breves y nombran lo que se ve: estado, valor y unidad. Las tablas se pueden ordenar y, en móvil, cada fila se pliega conservando el nombre de cada valor.

La navegación usa Resumen, Servicio, Experimentos, Gemelo y Actividad. La selección se identifica mediante texto, fondo y `aria-current`. En móvil pasa a una fila desplazable, manteniendo todos los destinos accesibles. Hay enlace para saltar al contenido y contorno visible de foco.

El Resumen consulta la API protegida con sondeo adaptativo y distingue «Sin conexión», «Desactualizado», «Motor activo» y «Motor en reposo». La hora mostrada corresponde a esa comprobación, no a una medición de inferencia. Las señales del motor (en ejecución, en cola y caché KV) muestran «—» cuando no hay valor medido; las tendencias y gráficas solo se dibujan sobre muestras reales.

## Acceso y autorización

Better Auth 1.7.20 utiliza `better-sqlite3` 13.0.3. La base configurada mediante `TWIN_AUTH_DATABASE` persiste usuarios, cuentas, sesiones y límites de frecuencia. La tabla propia `twin_operator` relaciona IDs de usuario autorizados con su fecha de alta; se consulta en cada comprobación de acceso.

- Acceso con correo y contraseña. Alta pública deshabilitada; la creación de operadores se realiza desde una herramienta local.
- Sesiones de ocho horas, sin renovación deslizante ni caché de sesión en cookie. La expiración y revocación se comprueban contra SQLite.
- Cada página protegida y cada endpoint de producto valida sesión y pertenencia a `twin_operator` en el servidor. El layout también comprueba acceso, pero no constituye la única protección.
- El navegador comprueba la sesión al cambiar de sección, recuperar el foco y cada minuto. Una sesión expirada redirige al acceso; una cuenta sin permiso va a `/sin-permiso`. Estas comprobaciones complementan las del servidor.
- El registro de operadores es independiente de la sesión: una cuenta puede autenticarse y seguir sin autorización para consultar el panel.
- Origen permitido fijado por `BETTER_AUTH_URL`; Better Auth mantiene sus controles de origen. Límites persistentes: 100 solicitudes/minuto y 20 intentos/minuto para entrada con correo.
- SQLite usa WAL, claves foráneas y espera de bloqueo de cinco segundos. La base y los archivos de credenciales se crean con permisos restrictivos y permanecen ignorados.

Para la comunicación con Python, Next.js utiliza el secreto interno y añade `X-Actor-ID` obtenido de la sesión validada. El endpoint `/api/v1/operator-context` verifica el secreto y el formato del actor. Un encabezado enviado por el navegador no sustituye esa identidad. Este recorrido consulta estado; no aplica configuraciones ni habilita todavía operaciones de inferencia.

| Ruta web | Comportamiento |
|---|---|
| `/acceso` | Formulario, errores de autenticación/conexión y mensaje de sesión requerida. |
| `/sin-permiso` | Cuenta autenticada sin permiso; permite cerrar sesión. |
| `/resumen`, `/servicio`, `/experimentos`, `/gemelo`, `/actividad` | Requieren operador autorizado; protección también en cada página. |
| `/api/auth/[...all]` | Handler de Better Auth; alta pública deshabilitada. |
| `/api/session` | Usuario mínimo autorizado, 401 sin sesión o 403 sin permiso. Nunca devuelve token de sesión. |
| `/api/system` | Estado de Python con actor derivado de sesión; 401/403 antes de contactar Python y 503 si el backend no responde. |
| `/api/health` | Salud técnica mínima de CP-01, sin datos del operador ni del activo. |

Las lecturas protegidas usan `no-store`. Cerrar sesión requiere confirmación; cancelar devuelve el foco al control original. Un error de salida conserva el diálogo y permite repetir la operación. No hay todavía mutaciones de experimentos o perfiles expuestas.

## Preparación y administración local

Desde la raíz, después de preparar `.env` con `scripts/setup.py`:

```sh
pnpm --dir web install --frozen-lockfile
pnpm --dir web auth migrate
pnpm --dir web auth create operador@twin.local Operador
pnpm --dir web auth list
```

`migrate` utiliza las migraciones de Better Auth y `web/migrations/001-operators.sql`; puede repetirse. No se ejecutan migraciones implícitas al servir peticiones. `create` habilita el alta únicamente dentro del proceso CLI, genera una contraseña y la escribe en `.local/operator-initial.txt` con permisos 0600. Rechaza un usuario existente o un archivo de credenciales ya presente para no sobrescribirlos. El archivo es local: conserva su contenido en un gestor de contraseñas antes de retirarlo.

La administración de permisos se hace por correo:

```sh
pnpm --dir web auth grant correo@ejemplo.com
pnpm --dir web auth revoke correo@ejemplo.com
```

La revocación elimina el permiso y las sesiones de esa cuenta. No borra el usuario ni sus credenciales. La herramienta debe ejecutarla alguien con acceso local al equipo y a la base de datos.

Tras migrar, compilar y validar, se mantiene el procedimiento `python3 scripts/stack.py`. La URL configurada es `http://127.0.0.1:3000`; usar ese mismo origen para entrar. El panel no publica servicios fuera de loopback.

## Comprobaciones

```sh
uv run python scripts/check.py
pnpm --dir web format:check
pnpm --dir web exec playwright install chromium
pnpm --dir web test:e2e
python3 scripts/stack.py --smoke
```

Playwright arranca web/Python de prueba en 3100/8101 y crea una base SQLite independiente bajo `.local/evidence/cp02/`. No usa ni modifica la cuenta del operador real. Comprueba acceso anónimo, errores de credenciales, alta pública deshabilitada, navegación, permisos, expiración, revocación, persistencia tras reiniciar la web, origen externo y transmisión de identidad. También comprueba teclado, diálogo, estados de carga/desconexión, diseño móvil y accesibilidad automática con axe.

Las capturas y resultados quedan fuera de Git. Las capturas de pruebas utilizan usuarios de prueba. La prueba de desconexión visual intercepta la respuesta de la API; el smoke de integración comprueba por separado la caída real del backend. Estas pruebas no acreditan el motor, las métricas de inferencia ni RF-02–RF-12 completos.

Fuentes: [Better Auth con Next.js](https://better-auth.com/docs/integrations/next), [sesiones](https://better-auth.com/docs/concepts/session-management), [correo y contraseña](https://better-auth.com/docs/authentication/email-password), [diálogo Radix](https://www.radix-ui.com/primitives/docs/components/dialog).
