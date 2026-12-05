# Decisiones del proyecto: LLM Inference Twin

**Actualizado: 11 de noviembre de 2026**

Aquí recojo las decisiones del proyecto y su fundamento. Los apartados técnicos pendientes de ensayo están identificados como propuestas.

La revisión técnica y los contratos de medición están en [alcance y viabilidad](../planteamiento/alcance-y-viabilidad.md). La definición funcional de la interfaz está en [requisitos y pantallas](../planteamiento/requisitos-y-pantallas.md).

## KD-01. Un gemelo conectado al servicio de inferencia

**Decisión tomada.**

Quiero construir un gemelo conectado a un servicio de inferencia que pueda observar, predecir y actuar con mi autorización. La interfaz, la seguridad, la validación y el diseño del sistema forman parte del proyecto desde el principio.

La demostración conectará las observaciones del servicio con una predicción, una decisión desde la interfaz y un cambio aplicado. Después comprobaré cómo responde el servicio y cómo se actualiza el gemelo.

## KD-02. Ejecución en mi Mac

**Decisión tomada.**

Comparé mi VPS Hostinger KVM 1 con mi Mac y me decidí por el MacBook Pro con M4 Pro y 24 GB de memoria unificada. Descarté el VPS porque sus 1 vCPU y 4 GB de RAM resultan insuficientes para las necesidades de inferencia del proyecto. [Especificaciones del plan comparado](https://www.hostinger.com/es/servidor-vps).

La memoria del Mac se comparte entre el sistema, el modelo, la caché de inferencia y las demás aplicaciones. Dimensionaré el modelo con el backend, la interfaz y la observabilidad en ejecución.

## KD-03. Next.js y sistema de diseño

**Next.js y sistema de diseño: decididos. Detalles de implementación: por concretar.**

Decidí construir la interfaz con **Next.js**. Quiero una aplicación en la que pueda consultar el servicio, revisar los experimentos, comparar escenarios y controlar los cambios con claridad.

Definiré un sistema de diseño con tipografía, colores, espaciado, componentes, patrones de interacción y estados consistentes. Las pantallas deben distinguir datos actuales de predicciones, una configuración solicitada de la que está aplicada y una métrica válida de otra obsoleta o ausente. También cuidaré accesibilidad, navegación por teclado, mensajes de error y confirmaciones de acciones.

En CP-01 fijé TypeScript y App Router para organizar el frontend. En CP-02 definí la base con componentes propios y primitivas Radix. Después rehíce la interfaz con un sistema visual completo: tokens neutros, Geist e Inter locales, iconos Lucide y componentes propios en `web/components/ui`, con textos cortos. Los tokens y estados están en [diseño y acceso](diseno-y-acceso.md).

La interfaz incluirá:

- Vista del estado y estructura del servicio: host, motor, modelo y configuración efectiva.
- Métricas e históricos, con comparación entre valores observados y previstos.
- Gestión y consulta de experimentos, carga reproducida y resultados.
- Comparación de configuraciones y explicación de las recomendaciones.
- Aplicación autorizada de cambios, seguimiento de su progreso y registro del resultado.

## KD-04. Better Auth para el acceso

**Decisión tomada: Better Auth y sesiones en SQLite.**

Me decidí por Better Auth porque integra el inicio de sesión y la gestión de sesiones en la aplicación Next.js. Usaré SQLite para guardar usuarios, cuentas y sesiones en un archivo local. [Integración con Next.js](https://www.better-auth.com/docs/integrations/next), [configuración de SQLite](https://better-auth.com/docs/installation).

Next.js validará la sesión con `auth.api.getSession` y comprobará que el usuario pertenece a la lista de operadores autorizados antes de dar acceso al panel o ejecutar una operación. La interfaz tendrá inicio y cierre de sesión.

Las llamadas a Python pasarán por el servidor Next.js. Python escuchará en una interfaz interna y comprobará un secreto compartido entre ambos servicios. Next.js obtendrá la identidad del actor de la sesión validada y la adjuntará a cada acción; Python validará los parámetros y registrará el resultado.

Registraré quién solicitó un cambio, qué configuración pidió, cuándo se aplicó y cuál fue el resultado. Los secretos permanecerán en el servidor y fuera del repositorio. La integración deberá cubrir expiración de sesión, acceso denegado y llamadas directas a operaciones protegidas.

## KD-05. Backend Python e inferencia

**Python: decidido. Organización de interfaces: propuesta técnica.**

Decidí utilizar **Python** para el backend de experimentación, reproducción de trazas, observación, modelos del gemelo y control del servicio. vLLM es el motor de inferencia del proyecto; en Apple Silicon, la vía de ejecución estudiada es vLLM-Metal con MLX.

La distribución de responsabilidades propuesta es:

| Componente | Responsabilidad |
|---|---|
| Next.js + Better Auth | Interfaz, autenticación, sesión y operaciones web autorizadas. |
| Backend Python | Experimentos, contratos de datos, predicción, recomendaciones y control. |
| vLLM con backend Metal | Inferencia sobre Apple Silicon y telemetría del motor. |
| Prometheus | Recogida y consulta de métricas. |
| SQLite de Better Auth | Usuarios, cuentas y sesiones. |
| Persistencia experimental | Configuraciones, resultados, acciones y trazabilidad. |

Next.js y Python se comunicarán mediante una API con contratos explícitos. Los trabajos largos continuarán fuera del ciclo de renderizado y de una petición web corta. El backend mediará el acceso al servicio de inferencia y a sus operaciones de control.

## KD-06. Selección del modelo

**Selección abierta.**

Busco el modelo que ofrezca la mejor calidad de respuesta y pueda funcionar de forma estable junto con la aplicación en mi Mac. La consulta de [Can I Run](https://www.canirun.ai/) para este portátil aporta tres referencias de chat, código y razonamiento: GPT-OSS 20B, Qwen 3.5 9B y Qwen 3 8B. Las cifras de esa consulta están recogidas en el informe de viabilidad.

Can I Run calcula estimaciones de memoria y velocidad a partir del hardware y la cuantización. Las usaré para orientar la comparación. La selección dependerá del soporte del checkpoint en vLLM-Metal, la calidad de respuesta, el consumo total de memoria, el contexto, la concurrencia, el TTFT y el rendimiento medidos. [Método de estimación](https://www.canirun.ai/why).

La matriz de vLLM-Metal 0.29.0 recoge soporte para Qwen3 y Qwen3.5, y soporte experimental para GPT-OSS. Cada candidato requiere comprobar su formato y configuración de ejecución. [Modelos soportados](https://github.com/vllm-project/vllm-metal/blob/v0.29.0/docs/supported_models.md).

Evaluaré la calidad con tareas de uso representativas y el rendimiento del servicio con la carga sintética de Azure. Haré las pruebas con Next.js, Python y la telemetría levantados.

La pareja core/plugin 0.29.0 y Python 3.12 arm64 son las referencias de instalación revisadas. Registraré las versiones y el checkpoint utilizados en los ensayos. [Instalación](https://github.com/vllm-project/vllm-metal/blob/v0.29.0/docs/installation.md).

## KD-07. Configuración y cierre del bucle

**Bucle aplicado: decidido. Experimento A/B: propuesto.**

Para estudiar cómo cambia el comportamiento del servicio, propongo comparar dos configuraciones de concurrencia en una instancia del Mac. Mediré ambas bajo la misma carga antes de utilizar sus resultados para recomendar cambios. Un perfil apto para ensayos habrá superado arranque, memoria y control; su uso predictivo requerirá además calibración.

`max_num_seqs` es un candidato para ese control. Elegiré sus valores a partir del modelo, del contexto y de los ensayos. Mantendré el resto de parámetros controlado al comparar para poder explicar qué causó cada diferencia.

El flujo será: observo la configuración actual, comparo escenarios, reviso la recomendación, autorizo el cambio y compruebo cómo responde el servicio y cómo se actualiza el gemelo.

Si el ajuste requiere reiniciar, cerraré nuevas admisiones del experimento, drenaré las solicitudes y verificaré disponibilidad y configuración tras el calentamiento. El drenaje tendrá un límite configurado; si no termina, cancelaré el cambio sin abortar solicitudes automáticamente. Registraré la transición y su coste.

Compararé A/B bajo la misma carga y un estado inicial validado. Cuando B requiera reinicio, contrastaré su predicción durante la primera ventana estable posterior al calentamiento. Registraré por separado las pausas del replay, el vaciado de la cola y el coste de transición.

## KD-08. Carga de Azure y mediciones locales

**Contrato de datos verificado; selección de intervalos pendiente.**

Las trazas Azure 2024 aportan `TIMESTAMP`, `ContextTokens` y `GeneratedTokens`. Reproduciré tiempos y tamaños con entradas sintéticas, conservando sus relaciones. Las latencias de referencia procederán de mi servidor. [Fuente oficial](https://github.com/Azure/AzurePublicDataset/blob/207bed67dd10090b28ad4f745b2cfd41a11aace4/AzureLLMInferenceDataset2024.md).

Propongo caracterizar Conversation como primera familia de carga y utilizar Code como posible contraste. Documentaré el factor temporal, el contexto admisible, las exclusiones y los segmentos de calibración/prueba.

El reproductor conoce la longitud objetivo para generar la carga. El predictor causal recibirá únicamente información disponible en el momento de predecir. Separaré predicción, escenario impuesto y evaluación con información oracular.

## KD-09. Medición del servicio

**Contrato de medición propuesto; comprobación en ejecución pendiente.**

Mediré en el cliente el tiempo desde el envío efectivo hasta el primer fragmento no vacío de generación. Conservaré por separado el TTFT del servidor para distinguir ambos recorridos.

Calcularé los percentiles con registros por petición y utilizaré Prometheus para observar el estado y contrastar cantidades. Los buckets upstream próximos a 800 ms son 0,75 y 1 s; los registros individuales permiten evaluar ese umbral directamente. [Implementación](https://github.com/vllm-project/vllm/blob/v0.29.0/vllm/v1/metrics/loggers.py#L796-L826).

Verificaré las longitudes reales mediante los contadores de uso. Para el replay con Metal, revisaré `/v1/completions`, IDs de tokens, `add_special_tokens=false`, `max_tokens`, `ignore_eos=true` y las condiciones de parada. Metal 0.29.0 rechaza `min_tokens>0`. [Restricción del backend](https://github.com/vllm-project/vllm-metal/blob/v0.29.0/vllm_metal/platform.py#L244-L270).

Mantendré errores, solicitudes pendientes, rechazos y retraso del generador en los resultados. Cada señal tendrá tiempo, unidad y estado de calidad; diferenciaré un dato ausente de un cero válido.

## KD-10. Modelo y validación del gemelo

**Método inicial propuesto; precisión pendiente de validación.**

La fórmula `α·input + β·output + γ` es una referencia de coste individual. Para estimar TTFT y rendimiento con batching continuo, relacionaré carga, longitudes, configuración y estado inicial con resultados observados.

Propongo comenzar con una referencia empírica interpretable y comparar alternativas por su precisión y la utilidad de sus recomendaciones.

Para forecast, propongo la persistencia como baseline. La evaluación inicial mantiene ventanas de cinco minutos; el pronóstico continuo de la configuración actual y un escenario posterior a una reconfiguración conservarán tiempos de referencia distintos.

Los objetivos de la propuesta son 800 ms de SLO y errores máximos del 15 % en P95 TTFT y 10 % en rendimiento. Reservaré datos distintos para calibrar, seleccionar y validar. El test final se ejecutará con modelo y umbrales congelados. Publicaré cobertura, fallos, máximos y decisiones incorrectas, evaluando por separado la precisión del gemelo y el cumplimiento del servicio.

## KD-11. Pruebas y despliegue

**Plan de verificación propuesto.**

Prepararé pruebas de contratos, permisos, errores y cambios de configuración, además de la validación experimental del gemelo. La demostración debe cubrir el acceso autorizado, una recomendación, su aplicación y el retorno de nuevas observaciones.

Versionaré código, dependencias, checkpoints, configuración y resultados. Documentaré arranque, parada, copia/restauración y condiciones de revalidación. En Apple Silicon, el motor Metal y el backend Python de control serán nativos, con acceso al proceso de inferencia; los componentes portables podrán ejecutarse en contenedores coordinados. Comprobaré la reproducción del despliegue en otra máquina compatible.

Quiero relacionar las decisiones con los requisitos, las interfaces y las pruebas de la aplicación para poder comprobar cada funcionalidad.

## KD-12. Organización del trabajo

**Decisión tomada.**

Organizaré el trabajo según los requisitos de la aplicación, el valor de cada funcionalidad y el tiempo disponible. El diseño de la interfaz y los contratos de la API pueden avanzar en paralelo con los ensayos de inferencia. La calibración del gemelo utilizará las mediciones obtenidas en esos ensayos.

## Cómo voy a continuar

La base de versiones, servicios y comunicación de CP-01 queda recogida en [entorno y contratos](entorno-y-contratos.md). Los pasos siguientes conservan los ensayos y la integración funcional pendientes.

1. Concretar la biblioteca de componentes y la fecha de entrega; configurar Better Auth y el acceso de los operadores.
2. Comparar modelos capaces en el Mac y fijar checkpoint, cuantización, contexto y versiones con medidas de calidad y rendimiento.
3. Definir el sistema de diseño, la estructura Next.js y los contratos con Python. Puedo avanzar esta parte en paralelo con el piloto de inferencia.
4. Integrar autenticación, observación, reproducción de carga y experimentos reproducibles.
5. Calibrar el gemelo, comparar configuraciones y cerrar el bucle desde la interfaz con autorización y trazabilidad.
6. Ampliar capacidades sobre resultados medidos y completar las pruebas y la documentación de despliegue.

Daré el proyecto por demostrado cuando pueda entrar con una identidad autorizada, consultar el estado y sus predicciones, aplicar una configuración al servicio y comprobar que el gemelo recibe y evalúa el resultado. La calidad de esa aplicación y la validez de sus conclusiones forman parte del mismo objetivo.

## KD-13. Entornos separados y contratos verificables

**Decisión tomada en CP-01.**

Preparé el backend con FastAPI y Pydantic para validar datos y exportar OpenAPI. Los tipos TypeScript se generan desde ese contrato; las comprobaciones detectan diferencias entre código, esquema y tipos. Las rutas de experimentos y control se incorporarán en sus checkpoints, con autenticación y pruebas de comportamiento.

Fijé las dependencias web con pnpm y las de Python con uv. El motor tiene un entorno independiente para que sus dependencias no condicionen las de la API. La pareja core/Metal 0.29.0 quedó instalada y verificada en CP-03, con artefactos identificados y dependencias bloqueadas. El arranque exige que Metal sea la plataforma efectiva: la presencia del paquete no basta para descartar una caída a CPU. La incidencia de Transformers y su versión compatible están documentadas en el piloto.

Para la primera base ejecuto web, Python y Prometheus nativamente y ligados a loopback, con un supervisor que arranca y detiene sus propios procesos. Prometheus utiliza un binario oficial con checksum verificado. Esta disposición permite comprobar la integración local sin depender de un daemon de contenedores. Las versiones, rutas y límites de cada fase están en [entorno y contratos](entorno-y-contratos.md).


## KD-14. Acceso local de operadores y estados explícitos

**Decisión tomada en CP-02.**

Integré Better Auth con SQLite y acceso por correo/contraseña. El alta pública está deshabilitada: una herramienta local migra la base, crea cuentas y administra la tabla de operadores autorizados. Las sesiones duran ocho horas sin renovación deslizante ni caché en cookie; páginas y endpoints comprueban sesión y permiso en el servidor. Next.js obtiene de esa sesión la identidad que envía a Python.

Preparé navegación por las cinco secciones y un sistema visual con componentes propios y primitivas Radix para el diálogo de confirmación. El Resumen distingue conexión con la aplicación de disponibilidad del motor. Las funciones pendientes muestran ausencia de datos y requisitos; no hay mediciones de demostración confundibles con resultados reales. La implementación y sus pruebas se describen en [diseño y acceso](diseno-y-acceso.md).


## KD-15. Qwen3 8B como activo inicial del gemelo

**Selección experimental de CP-03; calibración pendiente de CP-08.**

Seleccioné `mlx-community/Qwen3-8B-4bit`, revisión `545dc4251c05440727734bcd94334791f6ab0192`, para continuar el replay y la observación. Sus perfiles de una y cuatro secuencias completaron las cargas del piloto con la aplicación levantada, sin errores y con incrementos de swap de 0 a 604,75 MiB en los ensayos de selección, por debajo del límite de 1536 MiB. El contexto queda en 2048, el lote de prefill en 512 y la fracción de memoria en 0,32. Mantengo el backend paged y desactivo prefix caching para controlar el efecto de repetir entradas.

La elección prioriza poder medir un servicio con margen de memoria y una variación real de concurrencia. Qwen3.5 obtuvo un criterio de calidad más, pero quedó muy cerca del límite de swap. GPT-OSS no superó la carga con los límites de memoria del banco compartido; su latencia y calidad no se pudieron evaluar. Qwen3 solo resolvió dos de las cuatro tareas exploratorias sin thinking: esa limitación se conserva y la elección no lo presenta como el mejor asistente general.

El [manifiesto de selección](../../config/inference-selection.json) fija pesos, tokenizer, runtime y configuración. Los [resultados del piloto](piloto-inferencia.md) distinguen intentos fallidos, medidas observadas y límites. Los perfiles están probados para el piloto; aún no están calibrados ni habilitan recomendaciones. La variación entre repeticiones y el incumplimiento de 800 ms en entradas largas exigen delimitar el dominio en CP-08. La interfaz y el controlador incorporarán esta selección en sus checkpoints.


## KD-16. Población compatible y particiones temporales de Conversation

**Decisión de preparación validada en CP-04; replay inicial validado en CP-05.**

Fijé Conversation mediante el SHA-256 del asset y conservé descripción, licencia CC BY 4.0 y atribución. La inspección completa encontró 27 303 999 filas del 12 al 18 de mayo de 2024, ordenadas en UTC. Con contexto 2048 quedan 17 917 793 compatibles: excluir el 34,3767 % reduce la entrada media de 1631,58 a 729,47 tokens y la salida de 105,51 a 46,55. Por ello delimito el estudio inicial a ese subconjunto y mantengo visible el sesgo; no ampliaré el contexto sin validar otra vez el motor.

Separé calibración del 12 al 15, ajuste el 16 y test los días 17 y 18, con finales exclusivos a medianoche UTC. Preparé los primeros cinco segundos de cada bloque con escala 0,01 y semilla 17 para comprobar después el replay. Son segmentos iniciales, no la campaña final de evaluación. CP-05 utilizará calibración; ajuste y test permanecen reservados.

El origen temporal es el inicio del intervalo, de modo que excluir una fila conserva el hueco correspondiente. Los manifiestos registran fuentes, parámetros, contexto, filas, motivos, resúmenes y hashes; permanecen preparados y sin confirmación de exclusiones. La ejecución requerirá revisar esa selección. La implementación, evidencia y límites están en [preparación de Azure](trazas-azure.md).


## KD-17. Fidelidad del replay y validez de las ventanas

**Implementación y ensayos de CP-05; calibración pendiente de CP-08.**

Implementé el envío abierto con reloj monotónico y prompts de IDs reproducibles, comprobados con el tokenizer seleccionado. El calendario no espera respuestas ni reintenta peticiones. Fijé antes del ensayo tolerancias de 20 ms para P95 de retraso y 100 ms para el máximo, un límite de 32 peticiones cliente activas y un plazo absoluto de 180 segundos por petición. Alcanzar un límite deja evidencia de las peticiones no enviadas e invalida la ejecución. La aceptación de las 50 exclusiones iniciales queda vinculada a su hash en cada ensayo local; el manifiesto padre permanece preparado e intacto.

Separé el TTFT de las cohortes de envío del rendimiento por ventana de finalización, ambos con intervalos de 300 segundos. Un timeout, una respuesta incompleta o una petición sin primera salida permanecen visibles. Las ventanas parciales o con menos de 100 envíos no sirven para evaluar el gemelo. Además, el ejecutor exige concordancia de tokens y solicitudes con los contadores del motor, drenaje real y respeto a los límites de memoria. El TTFT servidor se conserva aparte del cliente.

La carga inicial permitió verificar fidelidad y provocar un límite de admisión, pero sus 82 peticiones no ofrecen ventanas suficientes para calibración. El P95 de TTFT observado supera 800 ms. Mantengo ese incumplimiento y la necesidad de una campaña mayor, sin convertir la validez del reproductor en una afirmación sobre precisión del gemelo o capacidad sostenida. El protocolo, los resultados y sus límites están en [replay y medición](replay-y-medicion.md).


## KD-18. Coordinador persistente y trabajador independiente

**Implementación de CP-06.**

Separé la vida del experimento de la petición HTTP y del proceso de la API. SQLite conserva revisión de carga, clave idempotente, actor, fases, eventos y resultado; un proceso independiente ejecuta el replay y mantiene la reserva del motor. Repetir una clave consulta primero la operación persistida. La exclusión transaccional y el bloqueo heredado evitan que dos solicitudes o un reinicio lancen dos ensayos.

La parada deja de admitir y comprueba drenaje y liberación. Reiniciar la API permite seguir al mismo trabajador. Si desaparece, la aplicación conserva el resultado parcial y no reejecuta automáticamente; bloquea nuevas admisiones mientras el puerto siga ocupado. Elegí esta recuperación conservadora para evitar confundir la pérdida de conexión con un motor libre o detener un proceso cuyo PID haya cambiado de dueño.

La primera integración web prepara una revisión del segmento de calibración ya validado, ligada al hash de sus exclusiones. No expone aún intervalos arbitrarios ni los conjuntos reservados. Los detalles y las pruebas de ejecución, parada y recuperación se registran en [coordinación de experimentos](coordinacion-experimentos.md).


## KD-19. Separar observación actual y evidencia histórica

**Implementación de CP-07.**

La disponibilidad del motor y sus señales se consultan directamente con identidad verificada, origen, instante y caducidad. La configuración seleccionada no basta para afirmar un perfil efectivo: exijo reserva activa, fase compatible, manifiesto de arranque coincidente e identidad del modelo. Las versiones proceden del entorno validado; el panel explicita esa procedencia. Una señal ausente o una conexión perdida nunca produce un cero sintético.

Los resultados históricos conservan las ventanas originales y sus motivos de no evaluabilidad. Filtrar un intervalo selecciona ventanas solapadas sin recalcularlas; las peticiones se filtran por envío real, o por su instante planificado si no se enviaron. El P95 observado puede mostrarse en una ventana provisional, separado del P95 cerrado y de su suficiencia para calibrar. Los enlaces mantienen ejecución e intervalo para reconstruir el resultado desde Resumen hasta una petición o acción.

Las pruebas y límites se documentan en [observación y resultados](observacion-y-resultados.md). La próxima campaña debe reunir ventanas suficientes antes de habilitar estimaciones del gemelo.


## KD-20. Campaña pareada y referencia del planificador con abstención

**CP-08 validado; referencia congelada y test final pendiente.**

Fijé una matriz de 26 ensayos con los perfiles de una y cuatro secuencias: dos de admisión, dieciséis de calibración y ocho de ajuste. Las cargas conservan las exclusiones y contexto anteriores, incluyen tres niveles de ocupación planificada por debajo de la capacidad observada y una transición continua; cada pareja recibe el mismo calendario. Se repite la calibración con orden de perfiles invertido y semillas fijadas. Las ventanas son de 600 segundos: con 300, el mínimo de cien envíos obligaba a medir por encima del 83 % de ocupación. Ese mínimo no se reduce para aceptar segmentos insuficientes. El ejecutor exige revisar hashes, mantiene resultados fallidos y no repite ensayos automáticamente.

La referencia simula el planificador del motor: presupuesto de 512 tokens por paso, una o cuatro secuencias y un coste por paso más otro por token de prefill. El P95 depende del orden y la composición de la cola, que las tasas medias de una ventana no representan. El dominio se describe con llegadas y tokens ofrecidos por segundo y con las peticiones pendientes al inicio. Separa el oráculo que conoce la carga futura del forecast causal que solo observa el pasado y de una baseline de persistencia de métricas. Los parámetros y el dominio proceden únicamente de calibración; el ajuste no los modifica. Se exige cobertura y error por perfil con carga conocida; el forecast causal y la baseline se publican sin decidir la congelación. Se conserva la abstención fuera de dominio.

La congelación requiere la campaña completa y criterios superados antes del test reservado. Con carga conocida, el error máximo del P95 de TTFT en ajuste fue del 6,0 % en el perfil serial y del 9,4 % en el concurrente, y la referencia quedó congelada. El pronóstico causal falla en los cambios de nivel y no se presenta como predicción validada. El perfil concurrente reduce el P95 en todas las condiciones medidas, pero ninguno se acerca a 800 ms. Ejecuté la campaña con el reposo del equipo bloqueado, porque el reloj del replay se detiene mientras el Mac duerme. El protocolo y sus límites se detallan en [campaña y calibración](campana-y-calibracion.md).

## KD-21. Escenarios sobre la referencia congelada

**CP-09 validado.**

Quería poder plantear qué ocurre ante más carga sin salir de lo que medí. Por eso calculo los escenarios sobre cargas registradas: para simular un aumento acelero sus llegadas durante el intervalo elegido y conservo las peticiones y sus longitudes. La simulación empieza con el motor caliente y la cola vacía, que es el estado que cubre la campaña, y cada ventana pasa por el mismo dominio que la calibración.

Mantengo el objetivo de 800 ms aunque ningún perfil lo alcance. Con unos 2,1 ms por token de prefill y entradas de 1800–1900 tokens en el P95, la primera respuesta ronda los 4 s incluso con la cola vacía, así que prefiero mostrar el margen de cada perfil antes que rebajar el objetivo. Solo recomiendo cambiar cuando el perfil actual incumple y el otro reduce el peor P95 previsto en más de un 15 %, el error admitido del gemelo; por debajo de ese margen la diferencia no es concluyente y mantengo el perfil. Si algún perfil no es evaluable, no recomiendo.

Con las cargas de ajuste, un +40 % durante cinco minutos lleva al perfil concurrente en los niveles bajo y medio, y en los altos la carga sale del dominio. El cálculo y los resultados están en [escenarios y recomendaciones](escenarios-y-recomendaciones.md).

## KD-22. Cambio de perfil como pausa dentro del replay

**CP-10 validado.**

Quería que el cambio de perfil fuera una acción real sobre el servicio y no una simulación, pero sin que el reinicio contaminara la medición. Por eso lo aplico como una pausa dentro del experimento: detengo las llegadas, espero a que terminen las peticiones enviadas, reinicio el motor con el otro perfil y reanudo desplazando el resto del calendario. Así la ventana posterior empieza con la cola vacía, que es justo el estado que el gemelo sabe predecir, y el coste de la transición se mide por separado en lugar de esconderse en el P95.

Doy la configuración por aplicada solo cuando el propio motor declara los argumentos esperados al arrancar, no porque el comando los incluya. Antes de aplicar vuelvo a validar la recomendación: si cambió la referencia o el perfil de partida, la rechazo. Fijé el límite de drenaje en 90 s a partir del peor caso de la campaña, 56 s, y si se supera cancelo el cambio y mantengo el perfil anterior.

En las dos ejecuciones reales el gemelo acertó la primera ventana tras pasar a concurrente con un error del 0,05 % y del 0,15 %, y estimó que seguir en serial habría dejado el P95 un 34 % más alto. El cambio costó unos 52 s sin admitir llegadas, casi todo el arranque del motor. El detalle está en [cambio autorizado de perfil](cambio-de-perfil.md).

## KD-23. Evaluación única del test reservado y previsión en frontera

**CP-11 validado.**

Ejecuté la partición reservada de test (17 y 18 de mayo) una sola vez con la referencia congelada de CP-08, sin reajustar parámetros ni cambiar umbrales. Para probar la política del gemelo en vivo añadí la previsión causal en cada frontera de ventana de 600 s, visible en Resumen y accionable desde Servicio con la misma confirmación compartida; si llega una previsión más reciente antes de confirmar, el cambio se rechaza.

Con carga conocida, el simulador volvió a superar los criterios en test: error máximo en P95 de TTFT del 8,3 % en serial (87,5 % de cobertura) y del 10,2 % en concurrente (93,8 %), con error de rendimiento ≤ 1,6 % y abstención fuera de dominio. En cambio, la previsión causal degrada cuando varía el régimen entre ventanas y ningún perfil alcanza los 800 ms (0 falsos «cumple»). Con un coste real de reinicio de unos 51 s en las dos ejecuciones en vivo y con el perfil concurrente por delante en todos los regímenes, fijar concurrente ofrece mejor resultado neto que cambiar en vivo desde serial. Los resultados y límites están en [test final y aceptación](test-final-y-aceptacion.md).

## KD-24. Copia verificada del estado y cierre reproducible

**CP-12 validado.**

Quería poder reconstruir la aplicación desde cero y restaurar su estado sin copiar a mano archivos SQLite abiertos en modo WAL. Por eso añadí `scripts/backup_state.py` sobre `sqlite3.backup()`, con un manifiesto de hashes SHA-256 y recuentos por tabla, permisos `0600` y rechazo mientras haya servicios o trabajadores activos. Los secretos de `.env`, los pesos del modelo y las trazas de Azure quedan fuera de la copia por defecto y se recuperan desde sus manifiestos fijados.

Probé la reconstrucción limpia desde `git archive HEAD` en un directorio aislado (`uv sync --locked`, `pnpm install --frozen-lockfile`, `setup.py`, `auth migrate`, `check.py` y `stack.py --smoke`) y la restauración íntegra de una copia real de 1128 archivos, comprobando con el stack levantado que la calibración congelada, los experimentos, los cambios de perfil y el acceso de operadores siguen íntegros. La prueba en un segundo Mac no la he podido hacer por falta de recursos, porque ni el proyecto ni la universidad disponen de otro equipo Apple Silicon con capacidades equivalentes. Los procedimientos, el recorrido de demostración y la trazabilidad de `RF-01`–`RF-12` están en [reproducción y entrega](../entrega/reproduccion-y-entrega.md).

## KD-25. Despliegue de consulta en contenedores

**Decisión tomada tras CP-12.**

Quería que la aplicación se pudiera desplegar en otra máquina sin depender de un segundo Mac. Docker Desktop no da acceso a la GPU Metal desde sus contenedores, y el trabajador de experimentos necesita el entorno de inferencia y las herramientas de memoria de macOS, así que el motor y el trabajador siguen siendo nativos. El resto se puede contenedorizar sin perder nada de lo que sirve para revisar resultados.

Por eso añadí `compose.yaml` con la web, Prometheus y la API en modo consulta (`TWIN_READ_ONLY=1`). En ese modo la API sirve los resultados, la calibración y los escenarios, pero rechaza con `409 read_only_deployment` cualquier orden que necesite el motor y no reserva ni reconcilia el proceso de inferencia. El estado se carga en un volumen desde una copia de `backup_state.py`. Lo comprobé en este Mac con el estado real restaurado: la calibración congelada sigue siendo válida dentro del contenedor, la web consulta y calcula escenarios con el operador restaurado y las órdenes al motor se rechazan con su motivo. El procedimiento está en [reproducción y entrega](../entrega/reproduccion-y-entrega.md#despliegue-de-consulta-con-docker).
