# Requisitos funcionales y pantallas

**26 de octubre de 2026**

En relación con las vistas que voy a mostrar en el gemelo, las organicé en **Resumen, Servicio, Flujo, Experimentos, Gemelo y Actividad**. Busco plantear un recorrido principal que permita observar el servicio, ejecutar una carga, comparar escenarios, autorizar un cambio y comprobar su efecto. El acceso lo voy a resolver con Better Auth.

## 1. Acceso

Para entrar a la aplicación planteé una pantalla de inicio de sesión. En esa misma vista quiero mostrar si hubo un error al autenticarse o si la cuenta tiene el acceso denegado.

- **RF-01 · Acceder y salir.** Voy a usar Better Auth para gestionar la sesión y Next.js para comprobar su validez y los operadores autorizados. Con la sesión válida se podrá entrar al Resumen; al cerrarla o cuando expire, habrá que autenticarse de nuevo. La comprobación de permisos también se hará en el servidor antes de ejecutar una operación.

## 2. Resumen

En el Resumen busco tener una primera lectura de cómo está funcionando el servicio: su disponibilidad, el modelo y perfil efectivos, el experimento activo, la última actualización y el estado del gemelo. Para ubicar cada elemento, planteé un esquema donde se pueda seleccionar el host, el motor, el modelo o el gemelo y abrir sus detalles.

- **RF-02 · Consultar el estado.** Quiero poder elegir un intervalo y revisar peticiones, errores, P95 del tiempo hasta la primera salida (TTFT), solicitudes completadas correctamente/s y tokens de entrada/salida. Desde las gráficas se podrá abrir el experimento o registro relacionado. Las predicciones tendrán su horizonte y se distinguirán de las mediciones; si falta una predicción, se mostrará el motivo.

## 3. Servicio

En esta sección quiero reunir la información del Mac y de lo que está ejecutando: versión del motor, checkpoint, cuantización, contexto máximo configurado y perfil efectivo. Organicé los perfiles en una tabla que permita distinguir cuáles están aptos para ejecutar ensayos y cuáles ya cuentan con calibración para predecir.

- **RF-03 · Inspeccionar el activo.** La idea es consultar la configuración efectiva y las mediciones de cada perfil. También quiero ver las peticiones ejecutándose o en espera y la ocupación de caché KV, con su fuente y antigüedad. Para incluir estas señales y habilitar los perfiles, primero tengo que verificarlos en el Mac. Al seleccionar otro perfil validado se abrirá la confirmación de cambio de **RF-11**.

## 4. Flujo

En Flujo quiero ver cómo recorren el servicio las peticiones de un ensayo: cuándo llegan desde la traza, cuánto esperan en cola, qué secuencia del motor ocupan y cuándo responden. Planteé una escena que siga el experimento en curso y que, cuando termine, permita reproducirlo.

- **RF-13 · Seguir el flujo de peticiones.** Quiero elegir un experimento y, mientras se ejecuta, ver la cola, las secuencias ocupadas, la caché KV y las últimas respuestas junto con las señales medidas del motor y la última previsión del gemelo. Al terminar, la misma vista permitirá reproducir el ensayo, pausarlo, moverse por su línea de tiempo y cambiar la velocidad. Como el motor no informa qué secuencia atiende cada petición, la asignación la estimo a partir del orden de envío y del primer token, y así la indico. Los ensayos sin registro del ciclo de vida los reconstruyo desde sus eventos.

## 5. Experimentos

### Lista y preparación

Organicé esta parte en una lista de ejecuciones y un formulario para preparar la siguiente. En la lista quiero ver fecha, traza, perfil, estado y validez del resultado, con filtros por fecha y estado.

- **RF-04 · Preparar una carga.** Para preparar un ensayo necesito elegir una traza preparada, un intervalo y un factor temporal `s > 0`. Antes de empezar quiero revisar la duración de los envíos transformada, la cantidad de peticiones y las exclusiones por contexto, que tendré que confirmar. El ensayo usará el perfil efectivo, una semilla registrada y los límites de seguridad configurados. Dejé la preparación de datos en Python para que el navegador reciba resúmenes y resultados paginados.
- **RF-05 · Iniciar un experimento.** Para iniciar, el backend tendrá que comprobar que el servicio está disponible, que la configuración es compatible y que no hay otra ejecución o reconfiguración activa. Cada ejecución tendrá un ID y conservará traza, intervalo, factor, semilla, modelo, perfil y criterios de evaluación. Para evitar duplicados, repetir la misma clave de operación devolverá la ejecución existente; repetir el ensayo requerirá otra clave.

### Detalle de ejecución

Una vez iniciado el experimento, quiero seguirlo desde una vista de detalle. Ahí planteé mostrar la configuración registrada, la fase, el progreso de los envíos, las peticiones pendientes, los errores, el retraso del generador, las métricas y los cambios de perfil.

- **RF-06 · Detener la carga.** Quiero poder detener los nuevos envíos mediante una confirmación y conservar los resultados parciales. Las peticiones ya enviadas terminarán o alcanzarán su timeout. Para considerar que el servicio quedó libre, habrá que comprobar el motor: si el cliente agota su espera, la ejecución seguirá pendiente de comprobación hasta confirmar su finalización o cancelación efectiva.
- **RF-07 · Examinar resultados.** Para revisar el ensayo necesito las métricas por ventana, el cumplimiento del objetivo de servicio y la validez del replay. Planteé un listado filtrable para abrir cada petición y consultar ID, tiempos programado/efectivo, TTFT, duración, tokens esperados/observados, estado y error. Mientras los resultados sean parciales, aparecerán como provisionales.

## 6. Gemelo

### Estado y validación

En esta vista quiero poder entender con qué información está trabajando el gemelo. Por eso incluí la versión de su modelo, los perfiles y el rango de carga cubiertos, los periodos de calibración/prueba, el error de predicción y la cobertura evaluable.

- **RF-08 · Contrastar predicciones.** Busco comparar el P95 TTFT y el rendimiento previstos con los observados, tomando la misma ventana, perfil y carga. Si la comparación está incompleta o las condiciones son incompatibles, se explicará la causa. Hasta disponer de una calibración validada, el gemelo aparecerá como «pendiente de calibración».

### Escenarios y recomendación

Para comparar escenarios, planteé mostrar juntos la carga asumida, el estado inicial, el horizonte, los perfiles y los valores estimados, incluyendo su diferencia respecto al objetivo de servicio.

- **RF-09 · Calcular un escenario.** Quiero partir de una carga registrada, plantear una variación de esa carga y comparar perfiles calibrados. El estado inicial tiene que estar cubierto por los ensayos; inicialmente usaré cola vacía y servidor caliente. Este paso consiste en calcular y guardar estimaciones y supuestos. Si el escenario queda fuera del dominio validado, el resultado será «no evaluable» y se explicará por qué.
- **RF-10 · Revisar una recomendación.** Antes de decidir un cambio, quiero ver si la recomendación es «mantener», «cambiar de perfil» o «no evaluable», junto con sus motivos y condiciones. Si ningún perfil satisface el objetivo, esa limitación debe quedar visible. Al aplicar una recomendación, el backend comprobará que siga siendo válida para el estado actual.

### Confirmación y seguimiento del cambio

Para aplicar un cambio planteé un panel compartido con Servicio. Ahí quiero comparar el perfil actual con el solicitado, revisar los parámetros que cambian, el motivo y la necesidad de reiniciar. Después de confirmar, el mismo panel permitirá seguir la operación.

- **RF-11 · Aplicar un perfil.** El perfil elegido tendrá que estar autorizado y apto para ejecución. El backend comprobará permisos y condiciones, admitirá un único cambio pendiente y devolverá su ID. Para aplicarlo, el controlador Python nativo pausará nuevas llegadas, comprobará el drenaje y reiniciará el motor cuando haga falta. La reanudación dependerá de verificar la configuración y el calentamiento. Si vence el drenaje, se cancelará el cambio conservando las peticiones activas; si hay un fallo posterior, las nuevas admisiones seguirán detenidas hasta recuperar el servicio. Quiero conservar el actor, los valores anterior/nuevo, las fases y el resultado, y contrastar la predicción disponible en la primera ventana estable compatible, separando el coste de transición.

## 7. Actividad

En Actividad quiero poder revisar qué se hizo sobre el servicio y cuál fue el resultado. Para eso planteé un historial con fecha, actor, experimento asociado y configuración anterior/nueva.

- **RF-12 · Reconstruir una decisión.** Necesito filtrar por fecha, experimento y resultado, y abrir cada acción para consultar sus detalles. Cuando existan, tendrá enlaces al escenario, la ejecución y la evaluación posterior. También quiero conservar los cambios fallidos y los motivos de rechazo.

## Reglas comunes

- Al abrir un detalle, quiero conservar el experimento y el intervalo que estaba consultando. Cada vista debe mostrar sus filtros activos.
- Para interpretar las métricas necesito su unidad, periodo y calidad. El TTFT saldrá de eventos cliente y los tokens observados del uso informado por el motor. Si un corte impide recibir el recuento final, el dato quedará incompleto en lugar de aparecer como cero. Las señales internas requieren validación local.
- Mantengo las ventanas del contrato de medición, inicialmente de 300 s, con sus muestras y estado provisional/definitivo. Una petición fallida seguirá visible aunque carezca de TTFT.
- Dejé la gestión de operaciones en Python, guardando ID, estado y claves idempotentes en disco para poder consultar el progreso al recargar la web. Tras una caída del backend, las operaciones inconclusas quedarán como interrumpidas y habrá que comprobar el motor antes de aceptar nuevas órdenes. Cada pausa del replay delimitará un segmento con su perfil efectivo.
- Distingo un perfil apto, que superó las pruebas de arranque, memoria y control, de uno calibrado, que además tiene medidas para el gemelo. Esto permite ejecutar los ensayos que alimentarán la calibración. Para recomendar cambios usaré perfiles calibrados y datos vigentes.
- En todas las vistas quiero contemplar carga, vacío, error y desconexión, además de navegación por teclado y confirmaciones. Para distinguir medición, predicción y transición usaré etiquetas junto con el color.

Asigné los identificadores **RF-01 a RF-13** para relacionar cada pantalla con sus casos de uso, secuencias y pruebas. El detalle de cálculo y control lo recogí en [alcance y viabilidad](alcance-y-viabilidad.md).
