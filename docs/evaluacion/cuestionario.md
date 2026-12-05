# Cuestionario sobre la interfaz de LLM Inference Twin

Las imágenes son capturas de la aplicación durante un ensayo real. Responde según lo que entiendas al verlas.

---

### 1. Estado del servicio

![Resumen durante el ensayo](capturas/01-resumen.png)

Con solo esta pantalla, ¿qué está pasando ahora mismo en el servicio?

- a) El motor está activo con el perfil Serial, atiende 1 petición y hay 5 esperando.
- b) El motor está detenido y la pantalla muestra los últimos valores conocidos.
- c) El motor está atendiendo 6 peticiones a la vez.
- d) No sabría decirlo con esta pantalla.

### 2. Por qué cambia la latencia

![Flujo antes del cambio, con el perfil Serial](capturas/02a-flujo-serial.png)

![Flujo después del cambio, con el perfil Concurrente](capturas/02b-flujo-concurrente.png)

En la primera captura el P95 del TTFT es de 29,2 s y en la segunda de 3 s. Viendo las dos escenas, ¿a qué lo atribuyes?

- a) Con 4 secuencias el motor atiende varias peticiones a la vez y la cola se vacía.
- b) En la segunda captura llegan muchas menos peticiones.
- c) El modelo genera respuestas más cortas en la segunda captura.
- d) No se puede deducir de las imágenes.

### 3. La recomendación del gemelo

![Previsión de la próxima ventana y autorización del cambio](capturas/03-prevision-y-autorizacion.png)

¿Qué recomienda el gemelo y en qué se basa?

- a) Cambiar a Concurrente porque prevé un P95 de 11,9 s frente a 19 s con Serial, aunque ninguno de los dos cumple el objetivo de 800 ms.
- b) Cambiar a Concurrente porque con ese perfil se cumple el objetivo de 800 ms.
- c) Mantener Serial, porque las dos previsiones son parecidas.
- d) No queda claro qué recomienda.

### 4. Antes de autorizar

*Misma imagen que la pregunta 3.*

Antes de marcar la casilla, ¿te queda claro qué va a pasar con el servicio al aplicar el cambio?

- a) Totalmente: se pausan las llegadas, se vacía la cola, se reinicia el motor y se reanuda la carga.
- b) Bastante, aunque no sé cuánto tiempo estará el servicio parado.
- c) Poco, entiendo que cambia el perfil pero no qué implica.
- d) Nada.

### 5. Quién decide

*Misma imagen que la pregunta 3.*

El gemelo recomienda, pero el cambio solo se aplica si el operador marca la casilla y pulsa el botón. ¿Cómo lo valoras?

- a) Adecuado: evita aplicar un reinicio por error sin hacer lento el proceso.
- b) Excesivo: debería bastar con un botón.
- c) Insuficiente: pediría una confirmación adicional.
- d) Preferiría que el gemelo aplicara el cambio solo cuando lo recomienda.

### 6. Durante el cambio

![Servicio durante el cambio de perfil](capturas/04-cambio-en-curso.png)

Las tarjetas de arriba muestran «—» y «Motor detenido · sin dato». ¿Cómo lo interpretas?

- a) El motor se está reiniciando con el nuevo perfil y por eso no hay medidas en este momento.
- b) El motor ha fallado y el cambio no se ha podido aplicar.
- c) Hay 0 peticiones en ejecución y 0 en cola, con el motor funcionando.
- d) No lo sé.

### 7. Cuando el gemelo no da un número

![Escenario no evaluable](capturas/05a-escenario-no-evaluable.png)

![Escenario con recomendación](capturas/05b-escenario-recomendado.png)

En la primera captura el gemelo responde «No evaluable» y en la segunda da una recomendación con valores. ¿Qué te transmite el «No evaluable»?

- a) Que el escenario queda fuera de lo que el modelo sabe predecir y prefiere no dar una cifra, y eso me da más confianza.
- b) Que el escenario queda fuera de lo que sabe predecir, pero preferiría ver una estimación aunque sea aproximada.
- c) Que ha habido un error en el cálculo.
- d) No lo entiendo.

### 8. Peticiones excluidas

![Revisión de la carga antes de iniciar](capturas/06-revisar-carga.png)

Antes de iniciar el experimento, la pantalla indica que se excluyen 140 peticiones y no deja empezar hasta aceptarlo. ¿Por qué se excluyen?

- a) Porque superan el contexto de 2048 tokens que admite el modelo.
- b) Porque son peticiones que fallaron en la traza original.
- c) Porque el ritmo elegido no permite enviarlas todas.
- d) No queda claro.

### 9. Resultados por ventana

![Resultados por ventana al terminar](capturas/07-resultados-por-ventana.png)

La ventana 600–1200 aparece como «Provisional · No evaluable». ¿Por qué?

- a) Porque el cambio de perfil la cortó y no llegó a reunir suficientes envíos para medirla.
- b) Porque el ensayo falló en esa parte.
- c) Porque su P95 supera el objetivo de 800 ms.
- d) No lo sé.

### 10. Reconstruir la decisión

![Actividad del ensayo](capturas/08-actividad.png)

Con esta pantalla, ¿podrías responder quién pidió el cambio de perfil, a partir de qué previsión y en qué terminó?

- a) Sí, las tres cosas.
- b) Sé qué previsión lo motivó y cómo terminó, pero no identifico bien quién lo pidió.
- c) Solo sé que hubo un cambio.
- d) No.

