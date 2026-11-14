# Escenarios y recomendaciones · CP-09

Este bloque permite plantear qué pasaría con el servicio ante una carga distinta y decidir, con esa estimación, si conviene mantener el perfil actual o cambiarlo. El cálculo se apoya en la referencia congelada en CP-08 y no actúa sobre el motor: la aplicación del cambio se resuelve en CP-10.

## Cómo se construye un escenario

Para que la estimación siga dentro de lo que la campaña midió, un escenario no inventa una carga nueva. Parte de una carga registrada, es decir, de un replay validado a velocidad real, con la misma selección de modelo y ventanas de 600 segundos. Sobre ella se indica cuánto cambian las llegadas, durante qué intervalo y hasta qué horizonte se quiere mirar.

El cambio se aplica al ritmo de llegadas. Durante el intervalo elegido, el calendario registrado avanza más rápido o más lento según el factor: con un +40 % durante cinco minutos, en esos cinco minutos entran siete de la carga original. Las peticiones, sus longitudes y su orden se conservan, de modo que solo varía la intensidad. El horizonte debe ser múltiplo de la ventana y contener el cambio; si la carga registrada no alcanza a cubrirlo, el escenario se rechaza.

La simulación de cada perfil arranca con el motor caliente y la cola vacía, que es el estado inicial que cubren los ensayos. A partir de ahí, cada ventana se evalúa con el mismo dominio que la calibración. Si tiene menos de 100 envíos, si su carga sale de los rangos calibrados o si el perfil no está calibrado, el gemelo se abstiene en esa ventana y la vista indica qué variables quedaron fuera.

## Cómo se decide la recomendación

El objetivo del servicio es un P95 de TTFT inferior a 800 ms. Con las cargas medidas ningún perfil lo alcanza, por lo que cada estimación muestra cuánto se aleja de ese valor. Para comparar los perfiles se toma, en cada uno, el peor P95 previsto dentro del horizonte.

Si el perfil actual cumple el objetivo, se mantiene. Si no lo cumple, solo se propone cambiar cuando el otro perfil reduce ese P95 en más de un 15 %, el error máximo admitido para el gemelo. Una diferencia menor puede deberse al propio error de la estimación, así que en ese caso se mantiene el perfil actual. Cuando algún perfil no es evaluable dentro del horizonte, no hay recomendación.

Cada escenario se guarda en `storage/scenarios/` con sus supuestos y la versión de la referencia que lo calculó. Si esa referencia cambia, el escenario aparece como caducado y debe calcularse de nuevo antes de usarlo. La comparación con lo observado solo se muestra cuando el escenario reproduce sin cambios la carga, el perfil y la ventana de la ejecución de origen.

## Resultados con las cargas de ajuste

Para comprobar el comportamiento se aplicó un +40 % entre los segundos 300 y 600 a las cuatro cargas de ajuste, con el perfil serial como actual:

| Carga de ajuste | Llegadas en la ventana | P95 previsto serial / concurrente | Recomendación |
|---|---|---|---|
| Baja | 140 · 0,233/s | 19,75 s / 9,34 s | Cambiar a concurrente |
| Media | 177 · 0,295/s | 15,67 s / 11,31 s | Cambiar a concurrente |
| Alta→baja | 212 · 0,353/s | — | No evaluable |
| Alta | 218 · 0,363/s | — | No evaluable |

En las cargas baja y media el escenario es evaluable y la recomendación es pasar al perfil concurrente, que reduce el P95 previsto entre un 28 % y un 53 %, aunque ninguno de los dos se acerca a 800 ms. En las dos cargas altas, el aumento lleva las llegadas por encima de las 0,315 por segundo calibradas y el gemelo se abstiene. Sin cambio de carga, la comparación con lo observado reproduce los errores de ajuste de CP-08, con un máximo del 6,02 % en el perfil serial.

## Comprobación

```sh
uv run --locked pytest -q backend/tests/test_scenarios.py
pnpm --dir web exec playwright test -c playwright.native.config.ts tests/scenarios.native.ts
```

La auditoría nativa necesita la aplicación levantada.
