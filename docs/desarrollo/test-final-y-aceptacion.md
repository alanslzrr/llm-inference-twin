# Test final y aceptación · CP-11

Este bloque evalúa una sola vez el gemelo congelado en CP-08 sobre la partición reservada de test (17 y 18 de mayo de 2024), sin reajustar parámetros ni cambiar umbrales. Incorpora además la previsión causal en cada frontera de ventana de 600 s para seguir y aplicar la política del gemelo en vivo desde Resumen y Servicio.

## Protocolo y ejecución

El protocolo fijado en [test-protocol.json](../../config/test-protocol.json) y [test-loads.json](../../config/test-loads.json) define 16 ensayos pareados (dos días, cuatro regímenes y ambos perfiles con orden invertido entre días) y dos ejecuciones en vivo (`test-day2-high-low` y `test-day2-medium`) que arrancan en `serial` y aplican la decisión de la primera previsión mediante la confirmación compartida.

Los 16 ensayos pareados y las 2 ejecuciones en vivo completaron con `valid_replay` verdadero, contadores de motor coincidentes y cero disparos de la guardia de memoria. En los 16 ensayos pareados el retraso P95 de emisión quedó entre 2,32 y 2,40 ms (máximo 8,80 ms) y el pico de peticiones cliente en vuelo entre 6 y 12.

## Fidelidad del gemelo congelado

La evaluación única en `storage/evaluations/cp11/report.json` utiliza la referencia congelada `098a24d0` (versión `17bb6f76`) y exige cobertura ≥ 80 %, error máximo ≤ 15 % en P95 de TTFT y ≤ 10 % en completadas/s:

| Perfil | Modo | Ventanas predichas | Cobertura | Error P95 (med. / máx.) | Error completadas/s máx. | Criterio | Abstenciones |
|---|---|---:|---:|---:|---:|---|---|
| `serial` | Oráculo | 14 / 16 | 87,5 % | 3,6 % / 8,3 % | 0,9 % | Superado | 2 (`outside_training_bounds`) |
| `concurrent` | Oráculo | 15 / 16 | 93,8 % | 3,8 % / 10,2 % | 1,6 % | Superado | 1 (`outside_training_bounds`) |
| `serial` | Causal | 6 / 8 | 75,0 % | 41,6 % / 88,7 % | 62,4 % | No superado | 2 (`outside_training_bounds`) |
| `concurrent` | Causal | 7 / 8 | 87,5 % | 20,9 % / 105,4 % | 62,4 % | No superado | 1 (`outside_training_bounds`) |
| `serial` | Persistencia | 3 / 8 | 37,5 % | 28,7 % / 105,8 % | 61,5 % | No superado | 5 (`insufficient_past_targets`) |
| `concurrent` | Persistencia | 3 / 8 | 37,5 % | 20,4 % / 87,4 % | 61,5 % | No superado | 5 (`insufficient_past_targets`) |

Con carga conocida (oráculo), ambos perfiles superan los criterios con margen y se abstienen en las ventanas que salen del dominio calibrado. El modo causal solo observa la ventana cerrada anterior, así que su error sube cuando cambia el régimen entre ventanas (sobre todo en `high-low`), y la persistencia queda limitada a 3 de 8 ventanas evaluables.

## Servicio, políticas y cambio en vivo

Ningún perfil cumple el objetivo de 800 ms en las 16 ventanas evaluables del test: el P95 de TTFT mediano es 14,24 s en `serial` (máximo 22,29 s) y 9,69 s en `concurrent` (máximo 12,54 s), con un rendimiento acoplado a las llegadas (`0,96–1,04`). El gemelo mantuvo ese incumplimiento visible y registró 0 falsos «cumple».

Las políticas se comparan sobre las 16 ventanas pareadas usando la pausa media medida en los dos cambios en vivo (50,9 s):

| Política | Ventanas > 800 ms | Falsos «cumple» | Cambios | Sin admitir llegadas | P95 medio / máx. | Completadas/s |
|---|---:|---:|---:|---:|---:|---:|
| `fixed-serial` | 16 / 16 | — | 0 | 0,0 s | 14,59 s / 22,29 s | 0,246 |
| `fixed-concurrent` | 16 / 16 | — | 0 | 0,0 s | 9,89 s / 12,54 s | 0,246 |
| `reactive` | 16 / 16 | — | 8 | 406,9 s | 12,78 s / 22,29 s | 0,246 |
| `twin` (causal) | 16 / 16 | 0 | 6 | 305,2 s | 13,23 s / 22,29 s | 0,246 |

En las dos ejecuciones en vivo desde la interfaz (`serial` inicial, previsión en la frontera de 600 s y cambio confirmado a `concurrent` con `forecast_index` 1):

- **`test-day2-high-low`:** pausa de 45,8 s (2 peticiones en curso, 6 llegadas desplazadas); la ventana posterior resultó evaluable con P95 de 8,72 s frente a 9,29 s en `serial` fijo (+6,1 %), error de predicción del 22,2 % y rendimiento global de 0,229 frente a 0,238 pet/s.
- **`test-day2-medium`:** pausa de 56,0 s (3 peticiones en curso, 13 llegadas desplazadas; reinicio 44,9 s y calentamiento 1,3 s); la ventana posterior quedó `not_evaluable` (`window_open_or_pending`, 153 envíos tras desplazar el corte a 659,4 s), con rendimiento global de 0,243 frente a 0,254 pet/s.

Como `concurrent` domina a `serial` en todos los regímenes medidos y cada reinicio cuesta unos 51 s sin admitir llegadas, operar en `concurrent` fijo aporta mejor beneficio neto que reconfigurar en vivo desde `serial`. El valor demostrado del gemelo está en simular escenarios con carga conocida y orientar esa elección sin falsos positivos.

## Límites y comprobación

La comparación de políticas reutiliza las ventanas pareadas salvo en las dos ejecuciones en vivo, que sí incluyen drenaje, reinicio y cola vacía tras el cambio; además, cada carga de test tiene dos ventanas, de modo que cada regla decide una vez por carga. Cualquier revisión futura del modelo exigirá un nuevo test independiente.

```sh
uv run --locked pytest -q backend/tests/test_forecasts.py backend/tests/test_final_evaluation.py
pnpm --dir web exec playwright test tests/forecast.spec.ts
TWIN_POLICY_LOAD=test-day2-medium pnpm --dir web exec playwright test -c playwright.native.config.ts tests/policy.native.ts
```

La evaluación de la campaña ejecuta `scripts/evaluate_test.py` una sola vez sobre el manifiesto revisado y las ejecuciones en vivo, y rechaza sobrescribir un informe ya emitido.
