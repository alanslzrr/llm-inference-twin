import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
const evidence = path.resolve("../.local/evidence/cp08");
test("calibration evidence is protected and incomplete trials do not enable predictions", async ({
  page,
}) => {
  expect((await page.request.get("/api/calibration")).status()).toBe(401);
  const fixture = JSON.parse(
    readFileSync(
      path.resolve("../.local/evidence/cp02/test-fixture.json"),
      "utf8",
    ),
  );
  await page.request.post("/api/auth/sign-in/email", {
    data: { email: "operador@test.local", password: fixture.password },
    headers: { Origin: "http://127.0.0.1:3100" },
  });
  const response = await page.request.get("/api/calibration");
  expect(response.status()).toBe(200);
  const empty = await response.json();
  expect(empty.calibrated).toBe(false);
  const id = "00000000-0000-4000-8000-000000000008";
  await page.route("**/api/calibration", (route) =>
    route.fulfill({
      json: {
        ...empty,
        status: "campaign_incomplete",
        quality: "valid",
        reason: null,
        updated_at: new Date().toISOString(),
        campaign: "fixture",
        recorded_trials: 2,
        planned_trials: 26,
        profiles: {
          serial: {
            calibration_runs: 0,
            evaluable_calibration_windows: 0,
            evaluable_tuning_windows: 0,
          },
          concurrent: {
            calibration_runs: 0,
            evaluable_calibration_windows: 0,
            evaluable_tuning_windows: 0,
          },
        },
        trial_outcomes: [
          {
            run_id: id,
            trial_id: "admission-low-r1-serial",
            stage: "admission",
            state: "completed",
          },
        ],
      },
    }),
  );
  await page.goto(`/gemelo?id=${id}&from_s=0&to_s=300`);
  await expect(
    page.getByText("Campaña incompleta", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/no hay predicciones/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Calcular escenario" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Datos por perfil" }),
  ).toContainText("Serial (1 sec.)");
  await page.getByText(/Ensayos de la campaña/).click();
  await expect(
    page.getByRole("link", { name: id.slice(0, 8), exact: true }),
  ).toHaveAttribute("href", `/experimentos?id=${id}&from_s=0&to_s=300`);
  await page.getByRole("button", { name: "Simulador de escenarios" }).click();
  await expect(
    page.getByText(
      "Los escenarios necesitan una referencia validada y congelada.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Calibración y validación" }).click();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  mkdirSync(evidence, { recursive: true });
  await page.screenshot({
    path: path.join(evidence, "calibration-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({
    path: path.join(evidence, "calibration-mobile.png"),
    fullPage: true,
  });
  await page.unroute("**/api/calibration");
  await page.route("**/api/calibration", (route) =>
    route.fulfill({ status: 503, json: { message: "offline" } }),
  );
  await page.reload();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "No se pudo leer la calibración del gemelo" }),
  ).toContainText("No se pudo leer la calibración del gemelo");
  await expect(page.getByText("Sin estado", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Reintentar", exact: true }),
  ).toBeVisible();
});
