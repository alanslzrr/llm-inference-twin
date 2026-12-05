# Diagramas del proyecto

Para representar las pantallas, los recorridos y los estados de la aplicación preparé estos diagramas a partir de los [requisitos funcionales](requisitos-y-pantallas.md).

## 1. Navegación

```mermaid
flowchart LR
    Acceso["Acceso · Better Auth"] -->|Sesión válida y operador|Panel["Navegación principal"]
    Acceso -->|Cuenta sin permiso|SinPermiso["Sin permiso"]
    Panel -.->|Cerrar sesión o sesión caducada · RF-01|Acceso
    Panel -->|Entrada inicial|Resumen
    Panel --> Servicio
    Panel --> Flujo
    Panel --> Experimentos
    Panel --> Gemelo
    Panel --> Actividad

    subgraph Resumen["Resumen · RF-02"]
        Estado["Estado del servicio"]
        Prevision["Previsión de la siguiente ventana"]
        Ventanas["Resultados por ventana"]
    end
    subgraph Servicio["Servicio · RF-03"]
        Perfiles["Configuración y perfiles"]
        Control["Cambio de perfil"]
    end
    subgraph Flujo["Flujo · RF-13"]
        Escena["Escena en vivo o reproducción"]
    end
    subgraph Experimentos["Experimentos · RF-04–07"]
        Nuevo["Nuevo experimento"] --> Ejecucion["Ejecución"]
        Historial["Historial"] --> Ejecucion
        Ejecucion --> Peticiones["Resultados y peticiones"]
    end
    subgraph Gemelo["Gemelo · RF-08–10"]
        Simulador["Simulador de escenarios"]
        Calibracion["Calibración y validación"]
    end
    subgraph Actividad["Actividad · RF-12"]
        Historico["Historial de acciones"] --> DetalleAccion["Detalle de la acción"]
    end

    Control --> Cambio["Confirmar y seguir el cambio · RF-11"]
    Simulador --> Cambio
    Estado -.-> Perfiles
    Ventanas -.-> Ejecucion
    Calibracion -.-> Ejecucion
    DetalleAccion -.-> Ejecucion
    DetalleAccion -.-> Simulador
    DetalleAccion -.-> Control
```

Organicé las vistas en seis secciones. Se entra por el Resumen después de validar la sesión y el permiso de operador, y una cuenta sin permiso termina en su propia página. La confirmación del cambio de perfil es un panel compartido entre Servicio y el simulador del Gemelo, así que el operador autoriza un cambio siempre con la misma pieza, venga de la previsión en vivo o de un escenario. Las flechas punteadas son enlaces de contexto: conservan el experimento y el intervalo consultados, de modo que desde un resultado, una acción o un ensayo de la campaña se puede saltar a lo relacionado sin perder lo que se estaba mirando.

## 2. Casos de uso

```mermaid
flowchart LR
    Operador["Operador"]
    Motor["Motor · vLLM-Metal"]
    subgraph Sistema["LLM Inference Twin"]
        RF01(["RF-01 · Acceder y salir"])
        RF02(["RF-02 · Consultar el estado"])
        RF03(["RF-03 · Inspeccionar el activo"])
        RF04(["RF-04 · Preparar una carga"])
        RF05(["RF-05 · Iniciar un experimento"])
        RF06(["RF-06 · Detener la carga"])
        RF07(["RF-07 · Examinar resultados"])
        RF08(["RF-08 · Contrastar predicciones"])
        RF09(["RF-09 · Calcular un escenario"])
        RF10(["RF-10 · Revisar una recomendación"])
        RF11(["RF-11 · Aplicar un perfil"])
        RF12(["RF-12 · Reconstruir una decisión"])
        RF13(["RF-13 · Seguir el flujo de peticiones"])
    end
    Operador --- RF01
    Operador --- RF02
    Operador --- RF03
    Operador --- RF04
    Operador --- RF05
    Operador --- RF06
    Operador --- RF07
    Operador --- RF08
    Operador --- RF09
    Operador --- RF10
    Operador --- RF11
    Operador --- RF12
    Operador --- RF13
    RF05 -.->|«include»|RF04
    RF06 -.->|«extend»|RF05
    RF09 -.->|«include»|RF10
    RF11 -.->|«extend»|RF10
    RF03 --- Motor
    RF05 --- Motor
    RF06 --- Motor
    RF11 --- Motor
```

Relacioné las acciones del operador con los trece requisitos. El motor aparece como actor secundario en los casos que lo arrancan, lo detienen, lo reconfiguran o leen sus señales. Iniciar un experimento incluye siempre su preparación, y detener la carga solo tiene sentido dentro de un experimento iniciado. Calcular un escenario produce siempre una recomendación, y aplicar un perfil es la extensión opcional de esa recomendación cuando el operador decide autorizarla. La recomendación también llega sin que el operador la pida, porque durante un experimento el gemelo prevé la siguiente ventana en cada frontera.

### Descripción de los casos de uso

Para RF-02 a RF-13 la precondición común es una sesión válida con permiso de operador. Toda orden que modifica el servicio exige además origen interno y una clave idempotente, y cada rechazo queda registrado en Actividad con su motivo.

#### RF-01 · Acceder y salir

- **Precondición.** La cuenta de operador ya existe; el alta pública está deshabilitada.
- **Flujo principal.** El operador abre la aplicación, que lo lleva a Acceso. Introduce correo y contraseña y entra al Resumen con una sesión de 8 h. Para salir confirma «¿Cerrar la sesión?».
- **Alternativas y errores.** Con credenciales incorrectas se muestra «Correo o contraseña incorrectos.» y, tras 20 intentos en un minuto, «Demasiados intentos. Espera un minuto.». Si la cuenta no es de operador termina en Sin permiso. La aplicación comprueba la sesión cada minuto y al recuperar el foco, así que una sesión caducada o revocada devuelve a Acceso con el aviso «La sesión ha caducado. Vuelve a entrar.» sin esperar a la siguiente acción.
- **Postcondición.** Sesión activa o cerrada.

#### RF-02 · Consultar el estado

- **Flujo principal.** En el Resumen el operador ve el estado del motor y sus señales en vivo, que se actualizan cada 1,5 s durante un experimento y cada 5 s en reposo. Elige un experimento y un intervalo y revisa el P95 de TTFT por ventana frente al objetivo de 800 ms, con cada ventana marcada como final o provisional y como evaluable o no. Desde ahí abre la ejecución o la actividad relacionadas.
- **Alternativas y errores.** Sin conexión con la aplicación aparece «Sin conexión» con la opción de reintentar. Si el último dato tiene más de 15 s se marca como desactualizado y se muestra el último valor conocido, y con el motor detenido las señales aparecen sin dato. Si todavía no hay ensayos, la vista ofrece ir a Experimentos. Durante un experimento con el gemelo calibrado se añade la previsión de la siguiente ventana, solo para lectura.
- **Postcondición.** Ninguna sobre el servicio.

#### RF-03 · Inspeccionar el activo

- **Flujo principal.** En Servicio el operador consulta el equipo, el modelo, su revisión, el contexto y el lote, junto con los perfiles, sus secuencias y si están calibrados. Las señales del motor muestran las peticiones en ejecución y en espera y la ocupación de caché KV, cada una con su fuente y calidad.
- **Alternativas y errores.** El perfil efectivo solo aparece cuando la identidad del modelo está verificada y el trabajador controla el motor; en otro caso figura como sin verificar. Los botones para cambiar de perfil llevan a RF-11 y solo se activan con un experimento reproduciendo su carga, datos al día, el perfil efectivo verificado y ningún cambio pendiente. Si no se cumplen, la vista indica que el cambio está disponible mientras un experimento reproduce su carga.
- **Postcondición.** Ninguna sobre el servicio.

#### RF-04 · Preparar una carga

- **Precondición.** Las cargas de Azure están preparadas con sus exclusiones.
- **Flujo principal.** En Nuevo experimento el operador elige una carga y pide revisarla. La vista previa muestra el intervalo, las peticiones y las excluidas por contexto. Elige el perfil (serial con una secuencia o concurrente con cuatro) y el ritmo (×1, ×2 o ×4) y acepta excluir esas peticiones.
- **Alternativas y errores.** La preparación se rechaza si la carga no está disponible, si la vista previa ya no existe o si la carga cambió desde que se revisó. La partición reservada para el test exige la referencia congelada del gemelo.
- **Postcondición.** Vista previa ligada al hash de sus exclusiones.

#### RF-05 · Iniciar un experimento

- **Precondición.** Vista previa con las exclusiones aceptadas y ningún otro experimento activo.
- **Flujo principal.** El operador pulsa «Iniciar experimento». La web envía la orden con su clave, el coordinador comprueba las condiciones, guarda el experimento y lanza un trabajador independiente, que arranca el motor con el perfil, verifica los argumentos que declara, lo calienta y reproduce la carga. La web abre el detalle con la fase y el progreso.
- **Alternativas y errores.** Si el motor está ocupado por otra ejecución el botón queda deshabilitado y el backend responde que el servicio está ocupado. Si la orden no recibe respuesta, la web conserva la clave y ofrece «Reintentar solicitud»; repetirla devuelve la misma ejecución en lugar de crear otra. Si el motor no arranca o el protector de memoria lo detiene, la ejecución termina fallida con su motivo.
- **Postcondición.** Un único experimento en curso, con su ID y su configuración registrada.

#### RF-06 · Detener la carga

- **Precondición.** Experimento en curso sin parada pedida.
- **Flujo principal.** El operador pulsa «Detener envíos» y confirma. En torno a un segundo después el replay deja de admitir llegadas, las pendientes quedan sin enviar y las ya enviadas terminan. El trabajador drena el motor, comprueba que el puerto queda libre y cierra la ejecución como detenida.
- **Alternativas y errores.** Una parada pedida antes de arrancar el motor cierra la ejecución directamente. Si no se puede comprobar que el motor quedó libre, la ejecución pasa a pendiente de reconciliar y bloquea nuevos ensayos hasta confirmarlo. Si el trabajador desaparece, la ejecución queda interrumpida y no se repite sola.
- **Postcondición.** Resultados parciales conservados y motor libre.

#### RF-07 · Examinar resultados

- **Flujo principal.** El operador abre una ejecución desde el historial, filtrado por estado, perfil y fechas. Revisa las métricas por ventana frente al objetivo y la validez del replay, y recorre las peticiones filtradas por estado hasta abrir el detalle de cada una.
- **Alternativas y errores.** Mientras el experimento sigue en curso los resultados aparecen como provisionales. Un replay inválido muestra sus motivos, como llegadas enviadas tarde, el límite de peticiones en vuelo o contadores del motor que no cuadran con lo enviado. Una ventana no evaluable indica su causa, y una petición fallida sigue visible aunque no tenga TTFT.
- **Postcondición.** Ninguna sobre el servicio.

#### RF-08 · Contrastar predicciones

- **Flujo principal.** En Calibración y validación el operador revisa el estado de la referencia del gemelo, los ensayos registrados, el error máximo admitido y la cobertura mínima. Compara el error de predicción por perfil, consulta el dominio calibrado de cada uno y abre cualquier ensayo de la campaña en Experimentos.
- **Alternativas y errores.** Sin una referencia validada y congelada el gemelo aparece pendiente de calibración y el simulador de escenarios queda deshabilitado.
- **Postcondición.** Ninguna sobre el servicio.

#### RF-09 · Calcular un escenario

- **Precondición.** Referencia calibrada y congelada, y una carga registrada elegible, es decir, validada, a ritmo ×1 y sin cambio de perfil.
- **Flujo principal.** El operador elige la carga, el perfil actual, el horizonte de 600 o 1200 s y una variación de llegadas entre −50 % y +100 % con su inicio y duración. El gemelo simula ambos perfiles desde cola vacía, predice cada ventana y, si la carga no varía, compara con lo observado. El resultado se guarda entre los escenarios recientes.
- **Alternativas y errores.** Se rechaza una carga incompatible o demasiado corta y un horizonte inválido. Las ventanas que salen del dominio calibrado quedan como no evaluables junto con los rasgos fuera de rango. Un escenario calculado con otra versión del gemelo aparece como caducado.
- **Postcondición.** Escenario guardado con sus supuestos y su recomendación.

#### RF-10 · Revisar una recomendación

- **Precondición.** Un escenario calculado o un experimento en curso con el gemelo calibrado.
- **Flujo principal.** La recomendación llega desde un escenario o desde la previsión en frontera, que el gemelo calcula al cumplirse cada ventana de 600 s del segmento usando solo lo observado hasta ese momento. El operador ve si conviene mantener el perfil o cambiarlo, con los valores previstos para ambos y la tolerancia del error del modelo.
- **Alternativas y errores.** Si un perfil queda fuera de su dominio, por ejemplo serial con la cola ya acumulada, o faltan llegadas o salidas para prever, la recomendación es «no evaluable» y muestra la causa. Cuando ningún perfil alcanza el objetivo, esa limitación queda visible junto a la decisión.
- **Postcondición.** Recomendación registrada; las previsiones aparecen en Actividad con el gemelo como actor.

#### RF-11 · Aplicar un perfil

- **Precondición.** Experimento reproduciendo su carga sin parada pedida, ningún otro cambio pendiente y un perfil verificado distinto del efectivo. Si el cambio cita una previsión o un escenario, tiene que seguir vigente.
- **Flujo principal.** Desde Servicio o desde una recomendación, el panel compara el perfil actual con el solicitado. El operador marca «Autorizo reiniciar el motor con el perfil…» y aplica. El trabajador detiene las llegadas, espera hasta 90 s a las peticiones en curso, reinicia el motor, verifica los argumentos que declara y lo calienta. Después reanuda desplazando el resto del calendario, y el mismo panel muestra cada fase.
- **Alternativas y errores.** Se rechaza la orden si llegó una previsión más reciente, si el escenario caducó o si ya hay otro cambio pendiente. Si el drenaje supera los 90 s o el experimento termina antes, el cambio se cancela y se mantiene el perfil anterior. Si falla el arranque o la verificación, el cambio queda fallido y las admisiones siguen detenidas. Sin respuesta, la web reintenta con la misma clave.
- **Postcondición.** Perfil efectivo nuevo y tiempos de drenaje, reinicio y calentamiento registrados. Al terminar el ensayo, la primera ventana posterior se contrasta con lo previsto o se indica por qué no es evaluable.

#### RF-12 · Reconstruir una decisión

- **Flujo principal.** En Actividad el operador filtra por acción, operador y fechas y abre una acción. El detalle muestra el cambio asociado, el escenario de origen y la evaluación posterior, con enlaces a la ejecución, al escenario y al cambio en Servicio.
- **Alternativas y errores.** Los rechazos y los cambios cancelados o fallidos quedan con su motivo. Las previsiones del gemelo figuran con su propio actor.
- **Postcondición.** Ninguna sobre el servicio.

#### RF-13 · Seguir el flujo de peticiones

- **Flujo principal.** En Flujo el operador elige un experimento; por defecto se abre el que está en curso o el último. En vivo, la escena sigue al trabajador con 1,5 s de retraso y muestra las peticiones pasando por la traza, la cola, las secuencias del motor y las respuestas, junto con las señales medidas y la última previsión. Al terminar, la misma vista permite reproducir el ensayo, pausarlo, moverse por su línea de tiempo y cambiar la velocidad.
- **Alternativas y errores.** Los ensayos sin registro del ciclo de vida se reconstruyen desde sus eventos. La secuencia que atiende cada petición se estima por orden de envío y primer token, y así se indica. Sin ensayos, la vista ofrece ir a Experimentos.
- **Postcondición.** Ninguna sobre el servicio.

## 3. Recorrido del operador

```mermaid
flowchart TD
    Inicio(["Entrar como operador"]) --> Observar["Observar el servicio<br/>Resumen · Servicio · Flujo"]
    Observar --> Activo{"¿Experimento<br/>en curso?"}
    Activo -->|No|Preparar["Elegir carga, perfil y ritmo<br/>y revisar exclusiones"]
    Preparar --> Iniciar["Iniciar experimento"]
    Iniciar --> Arranca{"¿Arranca?"}
    Arranca -->|Motor ocupado o fallo|MotivoInicio["Leer el motivo"]
    MotivoInicio --> Observar
    Arranca -->|Sí|Seguir["Seguir la ejecución"]
    Activo -->|Sí|Seguir
    Seguir --> Evento{"¿Qué ocurre?"}
    Evento -->|Frontera de ventana|Prevision["Revisar la previsión del gemelo"]
    Evento -->|El operador para|Parar["Confirmar la parada"]
    Evento -->|Termina la carga|Resultados["Examinar resultados"]
    Parar --> Resultados
    Prevision --> Decision{"¿Recomendación?"}
    Decision -->|Mantener o no evaluable|Seguir
    Decision -->|Cambiar|Autoriza{"¿Autoriza<br/>el cambio?"}
    Autoriza -->|No|Seguir
    Autoriza -->|Sí|Cambio["Pausa, drenaje, reinicio<br/>y calentamiento"]
    Cambio --> Aplicado{"¿Resultado?"}
    Aplicado -->|Verificado|Seguir
    Aplicado -->|Drenaje agotado|Seguir
    Aplicado -->|Fallo al arrancar|Resultados
    Resultados --> HuboCambio{"¿Hubo cambio?"}
    HuboCambio -->|Sí|Contraste["Contrastar la primera ventana<br/>con lo previsto"]
    HuboCambio -->|No|Escenario
    Contraste --> Actividad["Reconstruir la decisión<br/>en Actividad"]
    Actividad --> Escenario["Calcular escenarios<br/>sobre la carga medida"]
    Escenario --> Observar
```

Este diagrama recoge el bucle completo que sigue el operador y es el recorrido que uso en la demostración. Cada decisión depende de lo que acaba de responder el sistema: el inicio puede rechazarse por un motor ocupado, la previsión puede recomendar mantener, cambiar o abstenerse, y el cambio puede quedar verificado, cancelarse por drenaje con el perfil anterior intacto o fallar y cerrar el ensayo. Al terminar, el contraste de la primera ventana y el registro en Actividad alimentan los escenarios con los que se prepara el siguiente experimento.

## 4. Ejecución de un experimento

```mermaid
sequenceDiagram
    actor O as Operador
    participant W as Next.js + Better Auth
    participant A as Python · coordinador
    participant T as Python · trabajador y replay
    participant M as vLLM-Metal

    Note over W,A: Cada llamada valida sesión, permiso, origen interno y parámetros.
    O->>W: Elegir carga, perfil y ritmo
    W->>A: Preparar vista previa
    A-->>W: Intervalo, peticiones y exclusiones con su hash
    W-->>O: Mostrar preparación
    O->>W: Aceptar exclusiones e iniciar
    W->>A: Iniciar con actor, clave y hash aceptado
    break La clave ya corresponde a una ejecución
        A-->>W: Devolver ID y estado existentes
        W-->>O: Abrir esa ejecución
    end
    break Motor ocupado, otra ejecución activa o carga cambiada
        A-->>W: Rechazar con motivo
        W-->>O: Mostrar el motivo
    end
    A->>A: Guardar ID, configuración y estado
    A->>T: Lanzar trabajador independiente
    A-->>W: ID de ejecución
    W-->>O: Abrir detalle
    T->>M: Arrancar con el perfil y verificar argumentos y modelo
    break El motor no arranca o el protector de memoria lo detiene
        T->>A: Cerrar como fallida con su motivo
    end
    T->>M: Calentar

    par Programación de carga abierta
        loop Llegadas programadas mientras la admisión esté abierta
            T->>M: Enviar petición sin esperar las anteriores
        end
    and Recepción independiente de respuestas
        loop Peticiones enviadas
            M-->>T: Streaming, uso final o error
            T->>T: Registrar tiempos, tokens y ciclo de vida
        end
    and Seguimiento y control
        loop Mientras haya envíos o peticiones pendientes
            W->>A: Consultar estado y ciclo de vida por ID
            A-->>W: Fase, métricas provisionales y nuevas transiciones
            opt El operador confirma detener
                O->>W: Detener envíos
                W->>A: Pedir parada
                A->>T: Marcar parada
                T->>T: Cerrar la admisión y conservar resultados parciales
            end
        end
    end

    T->>M: Drenar y comparar contadores del motor con lo enviado
    T->>M: Detener y comprobar puerto libre
    alt Replay válido y contadores coherentes
        T->>A: Completado
    else Parada confirmada
        T->>A: Detenido con resultados parciales
    else Replay inválido
        T->>A: Fallido con sus motivos
    else Liberación del motor sin comprobar
        T->>A: Pendiente de reconciliar
    end
    W->>A: Consultar resultados
    A-->>W: Ventanas, peticiones, validez y motivos
    W-->>O: Mostrar resultado completo o parcial
```

Aquí recogí la preparación, el seguimiento y la parada de un ensayo, junto con la consulta de resultados (RF-04 a RF-07 y RF-13). Separé el coordinador, que atiende a la web y guarda el estado, del trabajador que posee el motor y reproduce la carga. Por eso recargar la web o reiniciar la API vuelve a consultar el mismo ID sin afectar al ensayo, y si el trabajador desaparece la ejecución queda interrumpida sin repetirse sola. Las tres ramas paralelas muestran que el envío sigue el calendario de la traza sin esperar respuestas, mientras la web sigue el progreso y el registro del ciclo de vida que dibuja Flujo. Un ensayo solo se da por completado cuando los contadores del motor cuadran con lo enviado y el puerto queda libre, ya que un timeout del cliente no demuestra que el motor haya terminado.

## 5. Previsión, escenario y cambio de perfil

```mermaid
sequenceDiagram
    actor O as Operador
    participant W as Next.js + Better Auth
    participant A as Python · gemelo y coordinador
    participant T as Python · trabajador y replay
    participant M as vLLM-Metal

    Note over W,A: Cada llamada valida sesión, permiso, origen interno y parámetros.
    loop Cada frontera de ventana de 600 s durante el experimento
        T->>T: Prever la siguiente ventana con lo observado hasta ahora
        T->>A: Guardar previsión y recomendación
        W->>A: Consultar previsiones
        A-->>W: Mantener, cambiar o no evaluable con sus motivos
        W-->>O: Mostrar la previsión en Resumen, Servicio y Flujo
    end
    opt Comparación desde Gemelo
        O->>W: Elegir carga registrada, variación y horizonte
        W->>A: Calcular escenario
        A->>A: Comprobar dominio y simular ambos perfiles desde cola vacía
        alt Escenario evaluable
            A-->>W: P95, rendimiento y recomendación
        else Fuera de dominio o sin datos suficientes
            A-->>W: No evaluable y rasgos fuera de rango
        end
        W-->>O: Mostrar comparación
    end

    opt La recomendación es cambiar y el operador lo autoriza
        O->>W: Revisar perfiles y marcar la autorización
        W->>A: Solicitar cambio con clave, perfil y previsión o escenario
        break Previsión más reciente, escenario caducado u otro cambio pendiente
            A-->>W: Rechazar con motivo
            W-->>O: Mostrar el motivo
        end
        A-->>W: ID del cambio aceptado
        Note over W,A: Aceptado todavía no significa aplicado. El progreso se consulta por ID.
        T->>A: Recoger el cambio aceptado
        T->>T: Detener nuevas llegadas
        T->>M: Esperar a las peticiones en curso durante 90 s como máximo
        alt Se agota el drenaje
            T->>A: Cancelar y mantener el perfil anterior
        else Drenaje completado
            T->>M: Detener y arrancar con el perfil autorizado
            T->>M: Verificar argumentos declarados, modelo y calentamiento
            alt Fallo al arrancar o verificar
                T->>A: Cambio fallido y admisiones detenidas
            else Configuración verificada
                T->>T: Reanudar desplazando el resto del calendario
                T->>A: Perfil aplicado con tiempos de drenaje, reinicio y calentamiento
            end
        end
        W->>A: Seguir el cambio por ID
        A-->>W: Fase y resultado
        W-->>O: Mostrar seguimiento y enlace a Actividad
    end
    T->>A: Al terminar, contrastar la primera ventana del nuevo segmento
    A->>A: Guardar evaluación o causa no evaluable
```

En este recorrido separé las dos formas de obtener una recomendación de la decisión de modificar el servicio (RF-08 a RF-11). Durante un experimento, el trabajador pide al gemelo una previsión en cada frontera de ventana usando solo lo ya observado. Fuera de un experimento, el operador puede comparar perfiles sobre una carga medida con el simulador. En ambos casos el gemelo se abstiene cuando el estado queda fuera de lo que calibró. El cambio siempre lo autoriza el operador, y antes de aplicarlo vuelvo a comprobar que la recomendación sigue vigente. Lo aplico como una pausa dentro del replay, así que la ventana posterior empieza con la cola vacía y el coste de la transición se mide aparte. Al terminar el ensayo, la primera ventana completa del nuevo segmento se contrasta con lo previsto para ambos perfiles.

## 6. Estados de un experimento

```mermaid
stateDiagram-v2
    [*] --> Aceptado
    Aceptado --> EnCurso: El trabajador toma el motor
    Aceptado --> Detenido: Parada antes de arrancar
    state "En curso" as EnCurso {
        [*] --> Preparando
        Preparando --> Arrancando: Carga y prompts listos
        Arrancando --> Calentando: Argumentos y modelo verificados
        Calentando --> Reproduciendo
        Reproduciendo --> CambiandoPerfil: Cambio aceptado
        CambiandoPerfil --> Reproduciendo: Perfil verificado o cambio cancelado
        Reproduciendo --> Drenando: Fin de las llegadas
    }
    state "Cambiando de perfil" as CambiandoPerfil
    EnCurso --> Deteniendo: El operador confirma la parada
    Deteniendo --> Detenido: Motor drenado y libre
    EnCurso --> Completado: Replay válido y contadores coherentes
    EnCurso --> Fallido: Replay inválido, motor o cambio fallidos
    EnCurso --> PendienteReconciliar: Liberación del motor sin comprobar
    EnCurso --> Interrumpido: Desaparece el trabajador con el puerto libre
    state "Pendiente de reconciliar" as PendienteReconciliar
    PendienteReconciliar --> Interrumpido: Puerto libre confirmado
    Completado --> [*]
    Detenido --> [*]
    Fallido --> [*]
    Interrumpido --> [*]
```

Los estados son los que muestra la aplicación, y las fases internas de En curso son las que recorre la barra de etapas de Flujo. Solo puede haber un experimento sin terminar a la vez, de modo que «Pendiente de reconciliar» bloquea nuevos ensayos hasta confirmar que el motor quedó libre. Elegí esa espera conservadora para no confundir una conexión perdida con un motor disponible. Un experimento interrumpido conserva sus resultados parciales y no se vuelve a ejecutar automáticamente.

## 7. Estados de un cambio de perfil

```mermaid
stateDiagram-v2
    [*] --> Aceptado: Orden autorizada y vigente
    Aceptado --> Drenando: El replay pausa las llegadas
    Aceptado --> Cancelado: El experimento se detiene o termina antes
    Drenando --> Cancelado: Drenaje mayor de 90 s
    Drenando --> Reinicio: Peticiones en curso terminadas
    state "Reinicio del motor" as Reinicio {
        [*] --> Reiniciando
        Reiniciando --> Verificando: Motor arrancado con el nuevo perfil
        Verificando --> Calentando: Argumentos y modelo correctos
    }
    Reinicio --> Completado: Servidor caliente
    Reinicio --> Fallido: No arranca, configuración distinta o error al calentar
    Aceptado --> Interrumpido: Desaparece el trabajador
    Drenando --> Interrumpido: Desaparece el trabajador
    Reinicio --> Interrumpido: Desaparece el trabajador
    Completado --> [*]
    Cancelado --> [*]
    Fallido --> [*]
    Interrumpido --> [*]
```

Cada cambio avanza por fases que el operador sigue en el mismo panel donde lo autorizó. Doy la configuración por aplicada solo cuando el propio motor declara los argumentos esperados al arrancar. Una cancelación deja intacto el perfil anterior y el ensayo continúa. Un fallo mantiene las admisiones detenidas, porque reanudar con un motor en estado desconocido contaminaría la medición. Las cuatro salidas quedan en Actividad con su motivo.

## 8. Arquitectura del sistema

```mermaid
flowchart TB
    Operador(["Operador · navegador"]) --> UI
    subgraph Web["Aplicación web · Next.js"]
        direction LR
        UI["Interfaz · React"] --> BFF["Capa servidor<br/>sesión, permiso y rutas permitidas"]
        BFF --- Auth[("Better Auth · SQLite")]
    end
    BFF -->|Secreto interno e identidad del actor| API
    subgraph Py["Gemelo · Python"]
        direction LR
        API["API FastAPI<br/>consultas y órdenes"] --> Coord["Coordinador persistente"]
        Coord --- Store[("SQLite · experimentos,<br/>cambios y actividad")]
        API --- Gemelo["Simulador del planificador<br/>escenarios y previsiones"]
        Coord -->|Lanza| Worker["Trabajador independiente<br/>replay y cambio de perfil"]
        Worker -->|Previsión en frontera| Gemelo
        Worker --> Logs[("Registros por ejecución<br/>eventos y ciclo de vida")]
        API -->|Lee| Logs
        API --> Asistente["Asistente de consulta<br/>contexto de los registros"]
        Asistente -->|Escenario de carga| Gemelo
    end
    subgraph Activo["Activo y observación"]
        direction LR
        Motor["vLLM-Metal · MLX<br/>Qwen3-8B-4bit"]
        Prom["Prometheus"] -->|Recoge métricas| Motor
    end
    subgraph Consulta["Contenedor del asistente · solo CPU"]
        Pequeno["Qwen3.5-2B · llama.cpp"]
    end
    Asistente -->|Solo sin ensayo en curso| Pequeno
    Worker -->|Arranca, carga y reinicia| Motor
    API -->|Observa| Motor
    Prom -->|Recoge métricas| API
```

El navegador solo habla con la web. Su capa servidor comprueba la sesión y el permiso de operador y reenvía a la API únicamente las rutas permitidas, con el secreto interno y la identidad del actor. La API atiende consultas y órdenes; el coordinador guarda cada experimento en SQLite y lanza el trabajador, que es el único proceso que arranca, carga y reinicia el motor y que pide la previsión al simulador en cada frontera de ventana. Prometheus recoge las métricas del motor y de la API. El asistente de consulta forma parte de la API: cuando no hay ningún ensayo en curso, reúne los registros del gemelo y pregunta a un modelo pequeño que corre en su propio contenedor solo con CPU, así que no compite con el motor que se mide. Su única herramienta es el simulador de escenarios.
