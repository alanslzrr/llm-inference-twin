# Historial de fases

El proyecto se construyó en doce fases, de CP-01 a CP-12. Esta tabla resume qué incorporó cada una y enlaza el documento con el detalle, las comprobaciones y los límites.

| Fase | Qué incorporó | Documento |
|---|---|---|
| CP-01 | Primera base con Next.js, una API Python interna y Prometheus, con dependencias fijadas y contratos de datos. | [Entorno y contratos](entorno-y-contratos.md) |
| CP-02 | Acceso con Better Auth y SQLite, operadores autorizados y navegación por las cinco secciones iniciales. Flujo se añadió después. | [Diseño y acceso](diseno-y-acceso.md) |
| CP-03 | Motor nativo y selección de Qwen3 8B 4bit con perfiles de una y cuatro secuencias, probados con la aplicación levantada. | [Piloto de inferencia](piloto-inferencia.md) |
| CP-04 | Preparación de las trazas de Azure: fuente verificada, particiones temporales y cargas con exclusiones trazables. | [Trazas de Azure](trazas-azure.md) |
| CP-05 | Replay y medición verificados, con programación abierta, eventos por petición y rechazo explícito de ensayos inválidos. | [Replay y medición](replay-y-medicion.md) |
| CP-06 | Coordinación persistente de experimentos: preparación revisada, inicio, seguimiento y parada desde la web. | [Coordinación de experimentos](coordinacion-experimentos.md) |
| CP-07 | Observación y resultados: estado actual, ventanas históricas, peticiones y actividad enlazadas, con filtros y calidad explícita. | [Observación y resultados](observacion-y-resultados.md) |
| CP-08 | Campaña de 26 ensayos y calibración del simulador del planificador. Con carga conocida, el error máximo del P95 de TTFT en ajuste fue del 9,4 %. La referencia quedó congelada para el test final. | [Campaña y calibración](campana-y-calibracion.md) |
| CP-09 | Escenarios y recomendaciones: compara ambos perfiles sobre cargas medidas y recomienda mantener o cambiar. | [Escenarios y recomendaciones](escenarios-y-recomendaciones.md) |
| CP-10 | Cambio autorizado de perfil: el operador confirma, el motor se reinicia durante el experimento y la primera ventana posterior se contrasta con lo previsto. | [Cambio de perfil](cambio-de-perfil.md) |
| CP-11 | Test final sobre los días reservados con la referencia congelada: 16 ensayos pareados y 2 ejecuciones en vivo. Con carga conocida, los errores máximos de P95 fueron del 8,3 % y del 10,2 %. La previsión causal no cumplió el criterio y ninguna ventana alcanzó el objetivo de 800 ms. | [Test final y aceptación](test-final-y-aceptacion.md) |
| CP-12 | Reproducción y entrega: copia y restauración del estado, reconstrucción limpia desde las dependencias fijadas, recorrido de demostración, trazabilidad RF-01–RF-12 y despliegue de consulta con Docker Compose. | [Reproducción y entrega](../entrega/reproduccion-y-entrega.md) |

La instalación nativa con el motor no se ha repetido en un segundo Mac, porque ni el proyecto ni la universidad disponen de un equipo Apple Silicon equivalente. La salud de los servicios básicos no acredita que el gemelo esté disponible.
