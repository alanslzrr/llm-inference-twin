# LLM Inference Twin

En este proyecto planteo un gemelo digital de un servicio de inferencia ejecutado en mi Mac. Busco observar su comportamiento, comparar escenarios y aplicar cambios de configuración autorizados para comprobar después su efecto.

Las trazas de Azure aportan los tiempos y tamaños de las peticiones. Las mediciones proceden del servicio local y sirven para calibrar y evaluar el gemelo.

## Planteamiento de la aplicación

Organicé la interfaz en **Resumen, Servicio, Flujo, Experimentos, Gemelo y Actividad**. El recorrido principal es observar el servicio, ejecutar una carga, comparar perfiles, confirmar un cambio y revisar el resultado.

| Componente | Responsabilidad |
|---|---|
| Next.js | Interfaz y operaciones web autorizadas. |
| Better Auth | Acceso y sesiones, con persistencia local en SQLite. |
| Python | Experimentos, reproducción de carga, predicción y control. |
| vLLM-Metal / MLX | Inferencia nativa verificada en Apple Silicon. |
| Prometheus y registros por petición | Observación y contraste de resultados. |

## Documentación

- [Requisitos y pantallas](docs/requisitos-y-pantallas.md): trece requisitos vinculados a las vistas.
- [Diagramas](docs/diagramas.md): navegación, casos de uso descritos, recorrido del operador, secuencias y estados en Mermaid.
- [Decisiones](docs/key-decisions.md): elecciones técnicas y su fundamento.
- [Alcance y viabilidad](docs/alcance-y-viabilidad.md): contratos de datos, medición, control y validación.
- [Recursos](docs/Resources.md): fuentes oficiales de Azure y vLLM y su uso en el proyecto.
- [Entorno y contratos](docs/entorno-y-contratos.md): versiones fijadas, preparación local, API y comprobaciones de CP-01.
- [Reproducción y entrega](docs/reproduccion-y-entrega.md): instalación desde cero, copia y restauración verificadas, despliegue de consulta con Docker, demostración y trazabilidad de requisitos.

## Estado y próximos pasos

Tengo definido el alcance, la organización funcional y los diagramas. La primera base de implementación incorpora Next.js, una API Python interna y Prometheus, con dependencias fijadas y contratos de datos. El procedimiento de preparación y comprobación está en [entorno y contratos](docs/entorno-y-contratos.md).

La base de CP-02 añade acceso con Better Auth/SQLite, operadores autorizados y navegación por las cinco secciones. Su preparación está en [diseño y acceso](docs/diseno-y-acceso.md). CP-03 incorpora el motor nativo y selecciona Qwen3 8B 4bit con perfiles de una y cuatro secuencias, probados con la aplicación levantada. La comparación y sus límites están en [piloto de inferencia](docs/piloto-inferencia.md). CP-04 añade la [preparación de Azure](docs/trazas-azure.md): fuente verificada, particiones temporales y cargas con exclusiones trazables. CP-05 incorpora el [replay y la medición verificados](docs/replay-y-medicion.md), con programación abierta, eventos por petición y rechazo explícito de ensayos inválidos. CP-06 añade la [coordinación persistente de experimentos](docs/coordinacion-experimentos.md), con preparación revisada, inicio, seguimiento y parada desde la web. CP-07 integra la [observación y los resultados](docs/observacion-y-resultados.md): estado actual, ventanas históricas, peticiones y actividad enlazadas, con filtros y calidad explícita. CP-08 completa la [campaña y la calibración](docs/campana-y-calibracion.md): 26 ensayos medidos y una simulación del planificador que, con carga conocida, estima el P95 de TTFT de ambos perfiles con un error máximo inferior al 10 % en ajuste. La referencia queda congelada para el test final. CP-09 añade los [escenarios y recomendaciones](docs/escenarios-y-recomendaciones.md): compara ambos perfiles sobre cargas medidas y recomienda mantener o cambiar. CP-10 cierra el ciclo con el [cambio autorizado de perfil](docs/cambio-de-perfil.md): el operador confirma la recomendación, el motor se reinicia con el otro perfil durante el experimento y la primera ventana posterior se contrasta con lo previsto. CP-11 ejecuta el [test final y aceptación](docs/test-final-y-aceptacion.md) sobre los días reservados con la referencia congelada: 16 ensayos pareados y 2 ejecuciones en vivo con previsión en frontera de ventana confirman errores máximos de P95 del 8,3 % y 10,2 % con carga conocida, 0 falsos «cumple» y las limitaciones del cambio dinámico frente al perfil concurrente fijo. CP-12 cierra la [reproducción y entrega](docs/reproduccion-y-entrega.md): copia y restauración verificadas del estado local, reconstrucción limpia comprobada desde las dependencias fijadas, recorrido de demostración y trazabilidad RF-01–RF-12. Un despliegue de consulta con Docker Compose levanta la web, la API en modo consulta y Prometheus en cualquier máquina sobre el estado restaurado; la instalación nativa con el motor no se ha repetido en un segundo Mac porque ni el proyecto ni la universidad disponen de un equipo Apple Silicon equivalente. La salud de los servicios básicos no acredita que el gemelo esté disponible.

Los datos de ejecución, modelos descargados, credenciales y archivos de trabajo local quedan excluidos mediante `.gitignore`.
