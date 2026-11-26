/** Scenarios on the frozen reference: registered loads, abstention, contrast and recommendation. */
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
const root = path.resolve("..");
const evidence = path.join(root, ".local/evidence/cp09");
type Window = {
  evaluable: boolean;
  reason: string | null;
  relative_errors: { p95_ttft_ms?: number } | null;
};
type Forecast = { profile: string; evaluable: boolean; windows: Window[] };
test("scenarios use registered loads, abstain outside the domain and keep observations comparable", async ({
  page,
}) => {
  const credentials = readFileSync(
    path.join(root, ".local/operator-initial.txt"),
    "utf8",
  );
  const login = await page.request.post("/api/auth/sign-in/email", {
    data: {
      email: credentials.match(/^Correo: (.+)$/m)![1],
      password: credentials.match(/^Contraseña: (.+)$/m)![1],
    },
    headers: { Origin: "http://127.0.0.1:3000" },
  });
  expect(login.status()).toBe(200);
  const status = await (await page.request.get("/api/calibration")).json();
  expect(status.status).toBe("frozen_for_test");
  const sources = await (
    await page.request.get("/api/scenarios/sources")
  ).json();
  expect(
    sources.filter((s: { role: string }) => s.role !== "independent"),
  ).toHaveLength(status.planned_trials);
  const post = (data: object) =>
    page.request.post("/api/scenarios", {
      data,
      headers: { Origin: "http://127.0.0.1:3000" },
    });
  const tuning = sources.filter(
    (s: { role: string; profile: string }) =>
      s.role === "tuning" && s.profile === "serial",
  );
  let evaluable = 0;
  for (const source of tuning) {
    // Unchanged load: the contrast must reproduce the published known-load errors.
    const same = await (
      await post({
        source_run_id: source.run_id,
        current_profile: "serial",
        horizon_seconds: 1200,
      })
    ).json();
    for (const forecast of same.profiles as Forecast[]) {
      const limit = status.candidate_evaluations.find(
        (c: { profile: string }) => c.profile === forecast.profile,
      ).metrics[0].errors.p95_ttft_ms.maximum;
      for (const w of forecast.windows) {
        if (forecast.profile !== "serial") expect(w.relative_errors).toBeNull();
        else if (w.evaluable)
          expect(w.relative_errors!.p95_ttft_ms!).toBeLessThanOrEqual(
            limit + 1e-9,
          );
      }
    }
    const surge = await post({
      source_run_id: source.run_id,
      current_profile: "serial",
      load_factor: 1.4,
      change_start_s: 300,
      change_seconds: 300,
      horizon_seconds: 600,
    });
    expect(surge.status()).toBe(201);
    const scenario = await surge.json();
    const reasons = (scenario.profiles as Forecast[]).flatMap((p) =>
      p.windows.map((w) => w.reason),
    );
    if (scenario.recommendation.decision === "not_evaluable")
      expect(reasons).toContain("outside_training_bounds");
    else {
      evaluable += 1;
      expect(scenario.recommendation.limitations).toEqual([
        "no_profile_meets_slo",
      ]);
    }
  }
  expect(evaluable).toBeGreaterThan(0);
  const tooLong = await post({
    source_run_id: tuning[0].run_id,
    current_profile: "serial",
    load_factor: 1.4,
    change_seconds: 300,
    horizon_seconds: 1200,
  });
  expect(tooLong.status()).toBe(422);
  await page.goto("/gemelo");
  const form = page.getByRole("region", { name: "Escenarios y recomendación" });
  await expect(
    form.getByRole("button", { name: "Calcular escenario" }),
  ).toBeEnabled();
  await form.getByRole("combobox", { name: "Carga registrada" }).click();
  await page
    .getByRole("option", {
      name: new RegExp(`^${tuning[0].run_id.slice(0, 8)}`),
    })
    .click();
  await form.getByRole("combobox", { name: "Perfil actual" }).click();
  await page.getByRole("option", { name: "Serial · 1 secuencia" }).click();
  await form.getByRole("button", { name: "Calcular escenario" }).click();
  await expect(
    form.getByText("Vigente", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    form.getByRole("region", { name: "Estimación por perfil" }),
  ).toContainText("concurrent");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  mkdirSync(evidence, { recursive: true });
  await page.screenshot({
    path: path.join(evidence, "native-scenarios-desktop.png"),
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
    path: path.join(evidence, "native-scenarios-mobile.png"),
    fullPage: true,
  });
});
