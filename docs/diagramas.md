# Diagramas del proyecto

Para representar las pantallas y los recorridos que planteé, preparé estos cuatro diagramas a partir de los [requisitos funcionales](requisitos-y-pantallas.md).

## 1. Navegación

Organicé las vistas alrededor de las cinco secciones principales. El panel de cambio de perfil se comparte entre Servicio y Gemelo.

```mermaid
flowchart TB
    Acceso["Acceso · Better Auth"] -->|Sesión válida y permiso|Panel["Navegación principal"]
    Panel -->|Entrada inicial|Resumen["Resumen · RF-02"]
    Panel --> Servicio["Servicio · RF-03"]
    Panel --> Experimentos["Experimentos · RF-04–07"]
    Panel --> Gemelo["Gemelo · RF-08–10"]
    Panel --> Actividad["Actividad · RF-12"]

    Servicio --> Perfiles["Modelo, configuración y perfiles"]
    Experimentos --> Preparacion["Preparar carga"]
    Preparacion --> Ejecucion["Detalle de ejecución"]
    Ejecucion --> Resultados["Resultados y peticiones"]
    Gemelo --> Validacion["Estado y validación"]
    Gemelo --> Escenarios["Escenarios y recomendaciones"]
    Perfiles --> Cambio["Confirmar y seguir cambio · RF-11"]
    Escenarios --> Cambio
    Cambio --> DetalleAccion["Detalle de la acción"]
    Actividad --> DetalleAccion
    DetalleAccion -.->|Cuando exista|Ejecucion
    DetalleAccion -.->|Cuando exista|Escenarios
    Resumen -.-> Perfiles
    Resumen -.-> Ejecucion
    Panel -.->|Cerrar sesión o sesión caducada · RF-01|Acceso
```

## 2. Casos de uso

Relacioné las acciones del operador con los doce requisitos. Para RF-02 a RF-12, el acceso requiere sesión válida y permiso.

```mermaid
flowchart LR
    Operador["Operador"]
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
```

## 3. Ejecución de un experimento

Aquí recogí la preparación, el seguimiento y la parada de un ensayo, junto con la consulta de resultados. Corresponde a RF-04 a RF-07.

```mermaid
sequenceDiagram
    actor O as Operador
    participant W as Next.js + Better Auth
    participant P as Python · coordinador y replay
    participant M as vLLM-Metal

    Note over W,P: Cada llamada valida sesión, permiso, origen interno y parámetros.
    O->>W: Elegir traza, intervalo y factor temporal
    W->>P: Preparar vista previa
    P-->>W: Carga, exclusiones y límites
    W-->>O: Mostrar preparación
    O->>W: Confirmar exclusiones e iniciar
    W->>P: Iniciar con actor, clave y parámetros
    break La clave ya corresponde a una ejecución
        P-->>W: Devolver ID y estado existentes
        W-->>O: Abrir esa ejecución
    end
    P->>P: Comprobar servicio, perfil y disponibilidad
    break Servicio no disponible, perfil incompatible u operación activa
        P-->>W: Rechazar con motivo
        W-->>O: Mostrar el motivo
    end
    P->>P: Guardar ID, configuración y estado
    P-->>W: ID de ejecución
    W-->>O: Abrir detalle

    par Programación de carga abierta
        loop Llegadas programadas mientras la admisión esté abierta
            P->>M: Enviar petición sintética sin esperar las anteriores
        end
    and Recepción independiente de respuestas
        loop Peticiones enviadas
            M-->>P: Streaming, uso final o error
            P->>P: Registrar tiempos, tokens y resultado
        end
    and Seguimiento y control
        loop Mientras haya envíos o peticiones pendientes
            W->>P: Consultar progreso por ID
            P-->>W: Estado y métricas provisionales
            opt El operador confirma detener
                O->>W: Detener carga
                W->>P: Cerrar nuevos envíos
                P->>P: Conservar resultados parciales
            end
        end
    end

    P->>M: Comprobar finalización efectiva de las peticiones
    M-->>P: Estado del motor
    alt Finalización confirmada
        P->>P: Cerrar ejecución y evaluar ventanas y replay
        W->>P: Consultar resultados
        P-->>W: Métricas, peticiones, errores y validez
        W-->>O: Mostrar resultado completo o parcial
    else Finalización pendiente de comprobar
        P-->>W: Mantener pendiente y bloquear una nueva ejecución
        W-->>O: Mostrar el motivo
    end
    Note over P,M: Un timeout cliente no demuestra que el motor esté libre.
    Note over W,P: Recargar consulta el mismo ID. Tras una caída, se registra interrupción y se comprueba el motor.
```

## 4. Comparación y aplicación de un cambio

En este recorrido separé el cálculo del escenario de la decisión de modificar el servicio. Después del cambio, la observación vuelve al gemelo para evaluar el resultado. Corresponde a RF-08 a RF-12, con entrada alternativa desde Servicio (RF-03).

```mermaid
sequenceDiagram
    actor O as Operador
    participant W as Next.js + Better Auth
    participant P as Python · gemelo y controlador
    participant M as vLLM-Metal

    Note over W,P: Cada llamada valida sesión, permiso, origen interno y parámetros.
    opt Comparación desde Gemelo
        O->>W: Elegir carga y perfiles calibrados
        W->>P: Calcular escenario
        P->>P: Comprobar dominio y estado inicial
        alt Escenario evaluable
            P->>P: Estimar P95 y rendimiento
            P-->>W: Recomendación, fundamento y límites
        else Fuera de dominio o sin datos suficientes
            P-->>W: No evaluable y causa
        end
        W-->>O: Mostrar comparación
    end
    Note over O,P: El escenario solo calcula. Desde Servicio también se puede elegir un perfil apto para ensayos.

    opt El operador decide aplicar un perfil
        O->>W: Revisar parámetros y confirmar
        W->>P: Solicitar cambio con actor, clave y perfil
        break La clave ya corresponde a una operación
            P-->>W: Devolver ID y estado existentes
            W-->>O: Abrir seguimiento
        end
        P->>P: Revalidar perfil, estado y recomendación si existe
        break Condiciones inválidas u otro cambio pendiente
            P-->>W: Rechazar con motivo
            W-->>O: Mostrar el motivo
        end
        P->>P: Guardar acción y pausar nuevas llegadas
        P-->>W: ID de operación aceptada
        Note over W,P: Aceptada todavía no significa aplicada. El progreso se consulta por ID.
        P->>M: Comprobar drenaje con límite de tiempo
        M-->>P: Peticiones activas y en espera
        alt Se agota el tiempo de drenaje
            P->>P: Cancelar cambio y conservar peticiones activas
            P-->>W: Cancelación y estado actual
        else Drenaje completado
            opt El perfil requiere reinicio
                P->>M: Detener y arrancar con el perfil autorizado
            end
            P->>M: Verificar configuración y calentamiento
            M-->>P: Resultado
            alt Fallo al aplicar o verificar
                P->>P: Registrar fallo y mantener admisiones cerradas
                P-->>W: Fallo y estado real
            else Configuración verificada y servidor caliente
                P->>P: Registrar perfil efectivo y reanudar replay si corresponde
                P-->>W: Perfil aplicado
                P->>P: Recoger eventos del replay y consultar métricas en Prometheus
                P->>P: Contrastar predicción en ventana estable compatible de 300 s
                P-->>W: Evaluación o causa no evaluable y coste de transición
            end
        end
        P->>P: Conservar actor, valores anterior y nuevo, fases y resultado
        W-->>O: Mostrar seguimiento y enlace a Actividad
    end
```
