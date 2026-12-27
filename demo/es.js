import "./settings.js";
import { spanish } from "./language.js";

spanish({
  // Page
  "LLM Inference Twin | Live simulator": "LLM Inference Twin | Simulador en vivo",
  "This LLM server answers one or four requests at a time. Switching needs a restart that blocks new requests for about 51 seconds, so the twin first simulates both settings on the same traffic.":
    "Este servidor de LLM responde una o cuatro peticiones a la vez. Cambiar exige un reinicio que bloquea las peticiones nuevas unos 51 segundos, así que el gemelo simula antes las dos configuraciones con el mismo tráfico.",
  "Queue simulator": "Simulador de la cola",
  "Time": "Tiempo",
  "Recorded load": "Carga grabada",
  "Low": "Baja",
  "Medium": "Media",
  "High": "Alta",
  "High 2": "Alta 2",
  "Arrival rate": "Ritmo de llegada",
  "Hardware speed": "Velocidad del hardware",
  "Playback speed": "Velocidad",
  "Each block is a waiting request. Its height is the length of the input. P95 wait is the time to the first token that 95% of requests do not exceed.":
    "Cada bloque es una petición en espera y su altura es la longitud de la entrada. La espera P95 es el tiempo hasta el primer token que el 95 % de las peticiones no supera.",
  "In the server, a block fills with a muted tone while its input is read and with a bright one while its answer is written. Drag to turn the drawing.":
    "Dentro del servidor, el bloque se llena de un tono apagado mientras se lee su entrada y de uno vivo mientras se escribe su respuesta. Arrastra para girar el dibujo.",
  "Drawing of the two settings: the requests in line on a conveyor and the server with its bays. The figures are also in the text beside each one. The arrow keys turn it.":
    "Dibujo de las dos configuraciones: las peticiones en fila sobre una cinta y el servidor con sus huecos. Las cifras también aparecen en el texto junto a cada una. Las flechas del teclado lo giran.",
  "Queue and response time": "Cola y tiempo de respuesta",
  "Requests waiting": "Peticiones en espera",
  "Mean wait for the first token": "Espera media del primer token",
  "Simulated against measured": "Simulado frente a medido",
  "P95 wait in 16 ten-minute windows, measured with Qwen3-8B on a MacBook Pro M4 Pro and simulated again in this page. The load High 2 drops after minute 10.":
    "Espera P95 en 16 ventanas de diez minutos, medida con Qwen3-8B en un MacBook Pro M4 Pro y simulada de nuevo en esta página. La carga Alta 2 baja a partir del minuto 10.",
  "Measured and simulated P95 wait": "Espera P95 medida y simulada",
  "Accuracy and limits": "Precisión y límites",
  "These windows were also used to calibrate the twin. On reserved days of the trace, the largest error was 8.3% with one request at a time and 10.2% with four.":
    "Estas ventanas también sirvieron para calibrar el gemelo. En los días reservados de la traza, el mayor error fue del 8,3 % con una petición a la vez y del 10,2 % con cuatro.",
  "Forecasting live traffic did not work well enough: errors reached 88.7% and 105.4%. The tests support using the twin to compare settings under a known load.":
    "Predecir el tráfico en vivo no funcionó lo bastante bien: los errores llegaron al 88,7 % y al 105,4 %. Las pruebas respaldan el uso del gemelo para comparar configuraciones con una carga conocida.",
  "Requests above 2,048 tokens are excluded and arrivals are stretched to fit one laptop. The results do not apply to other hardware or models.":
    "Se excluyen las peticiones de más de 2048 tokens y las llegadas se espacian para que quepan en un portátil. Los resultados no valen para otro hardware ni otros modelos.",
  "Fitted costs": "Costes ajustados",
  "Each engine step writes one token per open answer and spends the rest of a 512-token budget reading new requests in order of arrival.":
    "Cada paso del motor escribe un token por respuesta abierta y gasta el resto de un presupuesto de 512 tokens en leer peticiones nuevas por orden de llegada.",
  "Load: Azure LLM inference trace 2024,": "Carga: traza de inferencia de LLM de Azure de 2024,",
  "), with the changes described above.": "), con los cambios descritos arriba.",

  // Simulation
  "One at a time": "Una a la vez",
  "Four at a time": "Cuatro a la vez",
  "P95 wait": "Espera P95",
  "as recorded": "como se grabó",
  "as measured": "como se midió",
  "Writing, {done} of {total} tokens": "Escribe, {done} de {total} tokens",
  "Reading, {done} of {total} tokens": "Lee, {done} de {total} tokens",
  "{answered} of {total} answered": "{answered} de {total} respondidas",
  "{count} waiting": "{count} en espera",
  "Free": "Libre",
  "Hypothetical hardware": "Hardware hipotético",
  "Both fitted costs are divided by the speed. No measurement supports this result.": "Los dos costes ajustados se dividen por la velocidad. Ninguna medición respalda este resultado.",
  "No recommendation": "Sin recomendación",
  "This load has {count} requests and the twin needs at least {least}. The figures are only a simulation.":
    "Esta carga tiene {count} peticiones y el gemelo necesita al menos {least}. Las cifras son solo una simulación.",
  "This load is outside the measured range in {quantities} per second. The figures are only a simulation.":
    "Esta carga está fuera del rango medido en {quantities} por segundo. Las cifras son solo una simulación.",
  "requests": "peticiones",
  "tokens read": "tokens leídos",
  "tokens written": "tokens escritos",
  "and": "y",
  "Keep one at a time": "Mantén una a la vez",
  "Switch to four at a time": "Cambia a cuatro a la vez",
  "It already meets the {target} s target.": "Ya cumple el objetivo de {target} s.",
  "P95 wait drops by {gain} compared with one at a time, more than the {margin} error margin of the twin.":
    "La espera P95 baja un {gain} frente a una a la vez, más que el margen de error del gemelo, del {margin}.",
  "The difference is within the {margin} error margin of the twin.": "La diferencia queda dentro del margen de error del gemelo, del {margin}.",
  "The service aims for a P95 wait of {target} s.": "El servicio busca una espera P95 de {target} s.",
  "Neither setting meets it with this load.": "Ninguna configuración lo cumple con esta carga.",
  "One setting meets it with this load.": "Una configuración lo cumple con esta carga.",
  "Both settings meet it with this load.": "Las dos configuraciones lo cumplen con esta carga.",
  "The hardware would have to be {speed} times as fast as the measured one.": "El hardware tendría que ser {speed} veces más rápido que el medido.",

  // Charts and tables
  "Requests waiting during the ten minutes": "Peticiones en espera durante los diez minutos",
  "Minute": "Minuto",
  "Requests": "Peticiones",
  "Mean seconds to the first token by moment of arrival": "Segundos medios hasta el primer token según el momento de llegada",
  "Minute of arrival": "Minuto de llegada",
  "Seconds, by half minute": "Segundos, por medio minuto",
  "{from} to {to}": "{from} a {to}",
  "Target": "Objetivo",
  "Simulated against measured P95 wait. Every point is inside the error margin. The values are in the data table.":
    "Espera P95 simulada frente a la medida. Todos los puntos están dentro del margen de error. Los valores están en la tabla de datos.",
  "Error margin, {margin}": "Margen de error, {margin}",
  "Simulated, seconds": "Simulado, segundos",
  "Measured, seconds": "Medido, segundos",
  "{load}, minutes {from} to {to}": "{load}, minutos {from} a {to}",
  "{window}, {setting}: {real} measured, {twin} simulated": "{window}, {setting}: {real} medido, {twin} simulado",
  "Load": "Carga",
  "{setting}, measured": "{setting}, medido",
  "Simulated": "Simulado",
  "Error": "Error",
  "Setting": "Configuración",
  "Per step": "Por paso",
  "Per token read": "Por token leído",
  "Median error": "Error mediano",
  "Largest error": "Mayor error",
  "of {margin} allowed": "de {margin} permitido",
});
