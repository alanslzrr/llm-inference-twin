import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import path from "node:path";
const id = "00000000-0000-4000-8000-000000000011";
const origin = { Origin: "http://127.0.0.1:3100" };
const prediction = (p95: number) => ({
  evaluable: true,
  reason: null,
  values: { p95_ttft_ms: p95, completed_requests_per_second: 0.25 },
});
const forecast = {
  experiment_id: id,
  created_at: new Date().toISOString(),
  model_version: "frozen",
  segment: 0,
  index: 1,
  horizon_start_s: 600,
  horizon_end_s: 1200,
  current_profile: "serial",
  slo_p95_ttft_ms: 800,
  features: { values: null, reasons: [] },
  profiles: {
    serial: prediction(14000),
    concurrent: prediction(9000),
  },
  recommendation: {
    decision: "change",
    profile: "concurrent",
    reasons: ["improvement_exceeds_tolerance"],
    limitations: ["no_profile_meets_slo"],
  },
};

test("the next-window forecast is shown apart from measurements and cited by the change", async ({
  page,
}) => {
  const f = JSON.parse(
    readFileSync(
      path.resolve("../.local/evidence/cp02/test-fixture.json"),
      "utf8",
    ),
  );
  await page.request.post("/api/auth/sign-in/email", {
    data: { email: "operador@test.local", password: f.password },
    headers: origin,
  });
  const original = await (await page.request.get("/api/observation")).json();
  await page.route("**/api/observation", (route) =>
    route.fulfill({
      json: {
        ...original,
        observed_at: new Date().toISOString(),
        active_experiment_id: id,
        pending_change_id: null,
        engine: {
          connected: true,
          model_verified: true,
          effective_profile: "serial",
          profile_source: "fixture",
        },
      },
    }),
  );
  await page.route(`**/api/experiments/${id}/forecasts`, (route) =>
    route.fulfill({ json: [forecast] }),
  );
  let sent: Record<string, unknown> | null = null;
  await page.route("**/api/profile-changes", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent = route.request().postDataJSON();
    return route.fulfill({
      status: 409,
      json: {
        code: "forecast_expired",
        message: "Hay una previsión más reciente.",
      },
    });
  });

  await page.goto("/resumen");
  const summary = page.getByRole("region", {
    name: "Previsión de la próxima ventana",
  });
  await expect(summary).toContainText("Previsión · no medida");
  await expect(summary).toContainText("Del segundo 600 al 1200");
  await expect(summary).toContainText("Cambiar a Concurrente (4 sec.)");
  await expect(summary.getByRole("button")).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // The advice also reaches the operator outside Servicio, and leads there.
  const notice = page.getByRole("status", { name: "Recomendación" });
  await expect(notice).toContainText(
    "El gemelo recomienda cambiar a Concurrente (4 sec.)",
  );
  await notice.getByRole("link", { name: "Revisar el cambio" }).click();
  await expect(page).toHaveURL(new RegExp(`/servicio\\?id=${id}`));
  await expect(notice).toHaveCount(0);

  const control = page.getByRole("region", {
    name: "Previsión de la próxima ventana",
  });
  await expect(control).toContainText("Ningún perfil alcanza 800 ms");
  await control
    .getByLabel(
      "Autorizo reiniciar el motor con el perfil Concurrente (4 sec.).",
    )
    .check();
  await control
    .getByRole("button", { name: "Aplicar Concurrente (4 sec.)" })
    .click();
  await expect(control.getByRole("alert")).toContainText(
    "Hay una previsión más reciente",
  );
  expect(sent).toMatchObject({
    experiment_id: id,
    profile: "concurrent",
    forecast_index: 1,
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // Dismissing hides it for this forecast only, also after a reload.
  await page.goto("/actividad");
  await expect(notice).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await notice.getByRole("button", { name: "Descartar" }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Actividad" })).toBeVisible();
  await expect(notice).toHaveCount(0);
  forecast.index = 2;
  await page.goto("/experimentos");
  await expect(notice).toContainText("ventana 3");
});
