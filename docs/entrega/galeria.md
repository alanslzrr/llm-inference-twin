# Galería de la interfaz

Capturas de la aplicación web con los datos reales del gemelo, una por sección. Resumen, Flujo, Experimentos y Actividad muestran el mismo ensayo, Test día 2 con carga media.

## Acceso

![Pantalla de acceso](galeria/01-acceso.png)

Pantalla de entrada. Solo entran los operadores dados de alta; no hay registro abierto.

## Resumen

![Resultados del ensayo en Resumen](galeria/02-resumen.png)

Resultados del último ensayo. La gráfica de la izquierda muestra la latencia inicial (TTFT) de cada petición frente al objetivo de 0,8 s, y la de la derecha el P95 de cada ventana de 600 s. La tabla dice qué ventanas son evaluables y, si no lo son, por qué. Por encima quedan el estado del motor y el selector de experimento.

## Servicio

![Estado y configuración del servicio](galeria/03-servicio.png)

Estado del motor en vivo (peticiones en ejecución, en cola y caché KV), la configuración con la que arranca y los dos perfiles calibrados, Serial y Concurrente. Más abajo está el último cambio de perfil con sus fases y lo que tardó cada una.

## Flujo

![Reproducción de un ensayo en Flujo](galeria/04-flujo.png)

Reproducción de un ensayo grabado: las peticiones salen de la traza, esperan en la cola, pasan por el motor y terminan en respuestas. En el minuto 6:22, con Serial, el motor atiende una petición, hay cinco esperando y el P95 de los últimos 30 s es de 22 s. La barra permite moverse por el ensayo a 1×, 10× o 60×.

## Experimentos

![Nuevo experimento y ejecución](galeria/05-experimentos.png)

A la izquierda se prepara un ensayo: se elige la carga, se revisa y se confirman las exclusiones antes de iniciarlo. A la derecha está la ejecución en curso o la última, con sus fases. Debajo quedan los resultados, las peticiones una a una y el historial de ensayos.

## Gemelo

![Simulador de escenarios](galeria/06-gemelo.png)

Simulador de escenarios. Sobre una carga ya medida se aplica un cambio de llegadas, aquí un 40 % más entre los segundos 300 y 600, y el gemelo compara los dos perfiles sin tocar el motor. En este caso recomienda Concurrente, con un P95 previsto de 11,31 s frente a 15,67 s con Serial.

![Calibración y validación](galeria/07-calibracion.png)

Calibración y validación. Muestra con cuántos ensayos se ajustó el simulador, el error que se admite y el peor error obtenido en ajuste, un 9,4 % con Concurrente. Los parámetros quedan congelados para que la evaluación del test sea imparcial.

## Actividad

![Registro de actividad](galeria/08-actividad.png)

Registro de auditoría con cada acción, su operador y la ejecución a la que pertenece, con filtros por acción, operador y fechas. En esta página se ve un cambio de perfil completo: la previsión del gemelo, la solicitud, el drenaje, el reinicio, la verificación y el calentamiento.

## Asistente

![Asistente sobre la sección Servicio](galeria/09-asistente.png)

El asistente se abre desde cualquier sección y responde con los datos registrados del gemelo. Debajo de cada respuesta indica de qué datos sale. Las conversaciones anteriores quedan en Historial y el botón + empieza una nueva.
