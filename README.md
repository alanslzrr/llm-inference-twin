# LLM Inference Twin

En este proyecto planteo un gemelo digital de un servicio de inferencia ejecutado en mi Mac. Busco observar su comportamiento, comparar escenarios y aplicar cambios de configuración autorizados para comprobar después su efecto.

Las trazas de Azure aportan los tiempos y tamaños de las peticiones. Las mediciones proceden del servicio local y sirven para calibrar y evaluar el gemelo.

## Planteamiento de la aplicación

Organicé la interfaz en **Resumen, Servicio, Experimentos, Gemelo y Actividad**. El recorrido principal es observar el servicio, ejecutar una carga, comparar perfiles, confirmar un cambio y revisar el resultado.

| Componente | Responsabilidad |
|---|---|
| Next.js | Interfaz y operaciones web autorizadas. |
| Better Auth | Acceso y sesiones, con persistencia local en SQLite. |
| Python | Experimentos, reproducción de carga, predicción y control. |
| vLLM-Metal / MLX | Vía de inferencia estudiada para Apple Silicon. |
| Prometheus y registros por petición | Observación y contraste de resultados. |

## Documentación

- [Requisitos y pantallas](docs/requisitos-y-pantallas.md): doce requisitos vinculados a las vistas.
- [Diagramas](docs/diagramas.md): navegación, casos de uso y dos secuencias en Mermaid.
- [Decisiones](docs/key-decisions.md): elecciones técnicas y su fundamento.
- [Alcance y viabilidad](docs/alcance-y-viabilidad.md): contratos de datos, medición, control y validación.
- [Recursos](docs/Resources.md): fuentes oficiales de Azure y vLLM y su uso en el proyecto.

## Estado y próximos pasos

Hasta ahora tengo definido el alcance, la organización funcional y los diagramas. La implementación y los ensayos son la siguiente etapa: validar motor y modelo en el Mac, integrar interfaz y backend, calibrar los perfiles y demostrar el ciclo completo con un cambio real.

Los datos de ejecución, modelos descargados, credenciales y archivos de trabajo local quedan excluidos mediante `.gitignore`.
