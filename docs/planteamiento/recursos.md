# Recursos

## Trazas de Azure

[Repositorio oficial: AzurePublicDataset](https://github.com/Azure/AzurePublicDataset) · [Descripción y descarga de las trazas de inferencia 2024](https://github.com/Azure/AzurePublicDataset/blob/master/AzureLLMInferenceDataset2024.md)

Elegí estas trazas porque aportan patrones de peticiones de servicios reales con los que preparar experimentos reproducibles. En CP-04 descargué y verifiqué **Conversation**, con `TIMESTAMP` para las llegadas, `ContextTokens` para el tamaño de entrada y `GeneratedTokens` para la longitud objetivo de salida. La [preparación validada](../desarrollo/trazas-azure.md) documenta fuente/hash, licencia, particiones y el sesgo de excluir filas incompatibles con contexto 2048. **Code** queda como posible contraste.

Con esos datos generaré peticiones sintéticas y adaptaré la escala temporal a la capacidad del Mac, conservando la relación entre tiempos y longitudes. Las mediciones de latencia y rendimiento procederán de mi servicio local: las trazas describen la carga, mientras que el gemelo representará el servicio que ejecuto y controlo.

Los datos se distribuyen bajo CC-BY. La fuente solicita citar a Stojkovic et al., *DynamoLLM: Designing LLM Inference Clusters for Performance and Energy Efficiency*, HPCA 2025.

## vLLM

[Repositorio oficial](https://github.com/vllm-project/vllm) · [Documentación](https://docs.vllm.ai/en/latest/) · [Métricas](https://docs.vllm.ai/en/latest/design/metrics/)

Elegí vLLM para disponer de un servicio de inferencia configurable que pueda someter a carga, observar y representar mediante el gemelo. Utilizaré su API de generación con streaming para enviar las peticiones y registrar su respuesta, y sus parámetros de ejecución para comparar perfiles operativos. Consultaré su documentación y código para interpretar la concurrencia, la cola y las métricas expuestas en `/metrics`.

Para ejecutarlo en el Mac, la vía estudiada es [vLLM-Metal](https://github.com/vllm-project/vllm-metal), el plugin comunitario para Apple Silicon que utiliza MLX. Su documentación servirá para comprobar instalación, modelos compatibles y restricciones del backend. Validaré en el piloto el modelo, los parámetros y las señales disponibles antes de utilizarlos en los experimentos del gemelo.
