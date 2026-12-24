# Documentación del proyecto

La documentación está agrupada en cuatro carpetas, en el orden en que se fue escribiendo: primero qué se quería construir, luego cómo se construyó por fases, después cómo se instala y entrega, y por último cómo lo evaluaron otras personas.

## [Planteamiento](planteamiento/)

Qué hace la aplicación y por qué tiene esa forma, antes de entrar en la implementación.

- [Requisitos y pantallas](planteamiento/requisitos-y-pantallas.md): qué muestra cada sección, acciones y reglas; punto de partida para los diagramas.
- [Diagramas](planteamiento/diagramas.md): navegación, casos de uso descritos, recorrido del operador, secuencias, estados y arquitectura en Mermaid.
- [Alcance y viabilidad](planteamiento/alcance-y-viabilidad.md): contratos técnicos, medición y ensayos pendientes.
- [Recursos](planteamiento/recursos.md): fuentes oficiales de Azure y vLLM y su uso en el proyecto.

## [Desarrollo](desarrollo/)

Cómo se construyó, fase a fase de CP-01 a CP-11. Cada documento explica qué se hizo en la fase, cómo se comprobó y con qué resultados.

- [Historial de fases](desarrollo/historial-de-fases.md): resumen de CP-01 a CP-12, con lo que añadió cada fase y su documento.
- [Decisiones](desarrollo/decisiones.md): alcance, stack y motivos de cada elección, con enlaces a la fase donde se aplicó.
- [Entorno y contratos](desarrollo/entorno-y-contratos.md): base de implementación, versiones, preparación, API y persistencia de CP-01.
- [Diseño y acceso](desarrollo/diseno-y-acceso.md): sistema visual, navegación, Better Auth, SQLite y administración de operadores de CP-02.
- [Piloto de inferencia](desarrollo/piloto-inferencia.md): selección de Qwen3, comparación de candidatos, admisión por memoria y límites de CP-03.
- [Preparación de Azure](desarrollo/trazas-azure.md): fuente fijada, inspección completa, población compatible, particiones y cargas reproducibles de CP-04.
- [Replay y medición](desarrollo/replay-y-medicion.md): programación abierta, streaming verificado, agregación y ensayos nativos de CP-05.
- [Coordinación de experimentos](desarrollo/coordinacion-experimentos.md): persistencia, idempotencia, autorización web, parada y recuperación de CP-06.
- [Observación y resultados](desarrollo/observacion-y-resultados.md): estado actual, ventanas históricas, filtros, navegación contextual y evidencia de CP-07.
- [Campaña y calibración](desarrollo/campana-y-calibracion.md): protocolo de CP-08, referencia del planificador, evaluación causal/oráculo y resultados de la campaña.
- [Escenarios y recomendaciones](desarrollo/escenarios-y-recomendaciones.md): cálculo, regla de recomendación y resultados de CP-09.
- [Cambio autorizado de perfil](desarrollo/cambio-de-perfil.md): revalidación, pausa y reinicio verificado, evaluación posterior y resultados de CP-10.
- [Test final y aceptación](desarrollo/test-final-y-aceptacion.md): evaluación única del test reservado, previsión en frontera, comparación de políticas y resultados de CP-11.

En [desarrollo/resultados](desarrollo/resultados/) están los resúmenes en JSON de CP-03 a CP-08. Cada uno está enlazado desde el documento de su fase.

## [Entrega](entrega/)

Cómo se instala, arranca, copia y demuestra el proyecto terminado.

- [Galería de la interfaz](entrega/galeria.md): una captura por sección de la aplicación web con lo que muestra cada una.
- [Reproducción y entrega](entrega/reproduccion-y-entrega.md): instalación desde cero, arranque y parada, copia y restauración del estado, recuperación, despliegue de consulta con Docker, asistente de consulta, demostración y trazabilidad RF-01–RF-12 de CP-12.

## [Evaluación](evaluacion/)

Material usado para que otras personas valoraran la interfaz.

- [Cuestionario](evaluacion/cuestionario.md): preguntas sobre capturas reales de la aplicación. Las capturas están en [evaluacion/capturas](evaluacion/capturas/).
