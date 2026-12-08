import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import Database from "better-sqlite3";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
const evidence = path.resolve("../.local/evidence/cp07");
const id = "00000000-0000-4000-8000-000000000007";
function fixture() {
  return JSON.parse(
    readFileSync(
      path.resolve("../.local/evidence/cp02/test-fixture.json"),
      "utf8",
    ),
  );
}
const windowResult = {
  index: 0,
  start_offset_s: 0,
  end_offset_s: 300,
  status: "provisional",
  observed_p95_ttft_ms: 20463.467917,
  p95_ttft_ms: null,
  completed_requests_per_second: null,
  output_tokens_per_second: null,
  partial_completion_rate: 0.31,
  observed_seconds: 259,
  sample_count: 82,
  completion_count: 82,
  failures: 0,
  pending: 0,
  missing_first_output: 0,
  evaluable: false,
  reasons: ["window_open_or_pending", "insufficient_sample"],
};
test("stored windows, bounded pages, raw requests, activity and context remain consistent", async ({
  page,
}) => {
  const f = fixture();
  const db = new Database(
    path.join(path.dirname(f.database), "experiments/experiments.sqlite"),
  );
  const stamp = new Date().toISOString();
  db.prepare(
    "INSERT INTO experiments(id,actor,input,manifest,state,phase,created_at,updated_at,result) VALUES(?,?,?,?,?,?,?,?,?)",
  ).run(
    id,
    "fixture-operator",
    JSON.stringify({ profile: "serial", speed_multiplier: 2 }),
    "{}",
    "completed",
    "completed",
    stamp,
    stamp,
    JSON.stringify({ valid_replay: true, windows: [windowResult] }),
  );
  for (let n = 1; n <= 25; n++)
    db.prepare(
      "INSERT INTO events(experiment_id,source_row,body) VALUES(?,?,?)",
    ).run(
      id,
      n,
      JSON.stringify({
        source_row: n,
        state: n === 25 ? "not_sent" : "completed",
        scheduled_offset_ns: n * 1e9,
        scheduled_ns: n * 1e9,
        sent_ns: n === 25 ? null : n * 1e9,
        ttft_ms: n === 25 ? null : 100 + n,
        emission_delay_ms: n === 25 ? null : 1,
        usage: n === 25 ? null : { prompt_tokens: 100, completion_tokens: 20 },
      }),
    );
  for (let n = 0; n < 25; n++)
    db.prepare(
      "INSERT INTO activity(actor,experiment_id,action,detail,created_at) VALUES(?,?,?,?,?)",
    ).run(
      n === 24 ? fixture().users["operador@test.local"] : "fixture-operator",
      id,
      "phase",
      `fixture-phase-${n}`,
      stamp,
    );
  try {
    await page.request.post("/api/auth/sign-in/email", {
      data: { email: "operador@test.local", password: f.password },
      headers: { Origin: "http://127.0.0.1:3100" },
    });
    await page.goto(`/resumen?id=${id}&from_s=0&to_s=300`);
    await expect(
      page.getByRole("link", { name: "Ver servicio y perfiles" }),
    ).toHaveAttribute("href", `/servicio?id=${id}&from_s=0&to_s=300`);
    await expect(
      page.getByRole("region", { name: "Ventanas medidas" }),
    ).toContainText("20,46 s");
    await expect(
      page
        .getByRole("region", { name: "Ventanas medidas" })
        .getByText("No evaluable")
        .first(),
    ).toBeVisible();
    await page.getByRole("link", { name: "Ver ejecución" }).click();
    await expect(page).toHaveURL(new RegExp(`id=${id}&from_s=0&to_s=300`));
    await expect(
      page.getByRole("button", { name: "Petición 25", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Petición 25", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Detalle de petición 25" }),
    ).toContainText('"sent_ns": null');
    await page.getByRole("button", { name: "Siguiente" }).click();
    await expect(
      page.getByRole("button", { name: "Petición 5", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Siguiente" }),
    ).toBeDisabled();
    await page.getByRole("combobox", { name: "Estado de petición" }).click();
    await page.getByRole("option", { name: "No enviada" }).click();
    await expect(
      page.getByRole("button", { name: "Petición 25", exact: true }),
    ).toBeVisible();
    await page.getByLabel("Desde (s)").fill("26");
    await page.getByRole("button", { name: "Aplicar intervalo" }).click();
    await expect(
      page.getByText("No hay peticiones que coincidan."),
    ).toBeVisible();
    await page.getByLabel("Desde (s)").fill("0");
    await page.getByRole("button", { name: "Aplicar intervalo" }).click();
    await page
      .getByRole("navigation")
      .getByRole("link", { name: "Actividad", exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`id=${id}&from_s=0&to_s=300`));
    await expect(
      page.getByText("fixture-phase-24", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Siguiente" }).click();
    await expect(
      page.getByText("fixture-phase-0", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Anterior" }).click();
    await expect(
      page.getByRole("row").filter({ hasText: "fixture-phase-24" }),
    ).toContainText("Operador");
    await expect(
      page.getByRole("row").filter({ hasText: "fixture-phase-23" }),
    ).toContainText("Operador eliminado");
    await page.getByRole("combobox", { name: "Operador" }).click();
    await page.getByRole("option", { name: "Operador", exact: true }).click();
    await page.getByRole("button", { name: "Filtrar actividad" }).click();
    await expect(
      page.getByText("fixture-phase-23", { exact: true }),
    ).toBeHidden();
    await expect(
      page.getByText("fixture-phase-24", { exact: true }),
    ).toBeVisible();
    await page.getByRole("combobox", { name: "Operador" }).click();
    await page.getByRole("option", { name: "Campaña local" }).click();
    await page.getByRole("button", { name: "Filtrar actividad" }).click();
    await expect(
      page.getByText("No hay acciones que coincidan."),
    ).toBeVisible();
    await page.getByRole("combobox", { name: "Operador" }).click();
    await page.getByRole("option", { name: "Todos" }).click();
    await page.getByRole("button", { name: "Filtrar actividad" }).click();
    await page.locator("tbody button.row-link").first().click();
    await expect(
      page.getByRole("region", { name: "Detalle de la acción" }),
    ).toContainText(id);
    await page
      .getByRole("link", { name: id.slice(0, 8), exact: true })
      .first()
      .click();
    await expect(
      page.getByRole("region", { name: "Peticiones medidas" }),
    ).toBeVisible();
    mkdirSync(evidence, { recursive: true });
    await page.screenshot({
      path: path.join(evidence, "results-desktop.png"),
      fullPage: true,
    });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({
      path: path.join(evidence, "results-mobile.png"),
      fullPage: true,
    });
    for (const endpoint of [
      `/api/experiments/${id}/windows`,
      `/api/experiments/${id}/requests/25`,
      "/api/observation",
    ]) {
      expect((await page.request.get(endpoint)).status()).toBe(200);
    }
    expect(
      (
        await page.request.get(`/api/experiments/${id}/windows?from_s=3&to_s=2`)
      ).status(),
    ).toBe(422);
  } finally {
    for (const table of ["activity", "events"])
      db.prepare(`DELETE FROM ${table} WHERE experiment_id=?`).run(id);
    db.prepare("DELETE FROM experiments WHERE id=?").run(id);
    db.close();
  }
});
test("live observations mark stale and disconnected retained values without fabricating zeros", async ({
  page,
}) => {
  const f = fixture();
  await page.request.post("/api/auth/sign-in/email", {
    data: { email: "operador@test.local", password: f.password },
    headers: { Origin: "http://127.0.0.1:3100" },
  });
  const original = await (await page.request.get("/api/observation")).json();
  await page.route("**/api/observation", (route) =>
    route.fulfill({
      json: {
        ...original,
        observed_at: new Date(Date.now() - 60000).toISOString(),
        engine: {
          connected: true,
          model_verified: true,
          effective_profile: "serial",
          profile_source: "fixture",
        },
        signals: {
          running: {
            value: 0,
            unit: "requests",
            source: "fixture",
            observed_at: new Date().toISOString(),
            quality: "valid",
          },
          waiting: {
            value: null,
            unit: "requests",
            source: "fixture",
            observed_at: null,
            quality: "missing",
            reason: "absent",
          },
        },
      },
    }),
  );
  await page.goto("/servicio");
  const status = page.getByRole("region", { name: "Conexión" });
  const metrics = page.getByLabel("Señales del motor");
  await expect(status).toContainText("Desactualizado");
  await expect(status).toContainText("perfil no confirmado");
  await expect(metrics).toContainText("—");
  await page.unroute("**/api/observation");
  await page.route("**/api/observation", (route) =>
    route.fulfill({ status: 503, json: { code: "backend_unavailable" } }),
  );
  await page.getByRole("button", { name: "Reintentar", exact: true }).click();
  await expect(status).toContainText("Sin conexión");
  await expect(metrics).toContainText("Último valor conocido");
  await page.unroute("**/api/observation");
  await page.getByRole("button", { name: "Reintentar", exact: true }).click();
  await expect(status).toContainText(/Motor (activo|en reposo)/);
});

test("profile change confirmation shows modified parameters and activity links to its scenario", async ({
  page,
}) => {
  const f = fixture();
  await page.request.post("/api/auth/sign-in/email", {
    data: { email: "operador@test.local", password: f.password },
    headers: { Origin: "http://127.0.0.1:3100" },
  });
  const now = new Date().toISOString();
  const expId = "00000000-0000-4000-8000-000000000010";
  const scenarioId = "00000000-0000-4000-8000-000000000011";
  const changeId = "00000000-0000-4000-8000-000000000012";
  const original = await (await page.request.get("/api/observation")).json();
  const change = {
    seq: 1,
    id: changeId,
    actor: "fixture-operator",
    experiment_id: expId,
    scenario_id: scenarioId,
    previous: "serial",
    profile: "concurrent",
    state: "completed",
    phases: [{ phase: "completed", at: now }],
    reason: null,
    result: { evaluation: { state: "evaluated", reason: null, window: null } },
    created_at: now,
    updated_at: now,
  };
  const scenario = {
    id: scenarioId,
    created_at: now,
    input: {
      source_run_id: expId,
      current_profile: "serial",
      load_factor: 1.4,
      change_start_s: 300,
      change_seconds: 300,
      horizon_seconds: 600,
    },
    assumptions: {
      window_seconds: 600,
      slo_p95_ttft_ms: 800,
      change_tolerance: 0.15,
    },
    source: { run_id: expId, profile: "serial", role: "tuning" },
    profiles: [
      {
        profile: "serial",
        evaluable: true,
        worst_p95_ttft_ms: 15000,
        slo_margin_ms: 14200,
        windows: [
          {
            index: 0,
            sample_count: 150,
            outside: [],
            evaluable: true,
            reason: null,
            predicted: {
              p95_ttft_ms: 15000,
              completed_requests_per_second: 0.25,
            },
            observed: null,
            relative_errors: null,
          },
        ],
      },
    ],
    recommendation: {
      decision: "change",
      profile: "concurrent",
      reasons: ["improvement_exceeds_tolerance"],
      limitations: ["no_profile_meets_slo"],
    },
    current: true,
  };
  await page.route("**/api/observation", (route) =>
    route.fulfill({
      json: {
        ...original,
        observed_at: now,
        active_experiment_id: expId,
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
  await page.route("**/api/profile-changes?*", (route) =>
    route.fulfill({ json: [change] }),
  );
  await page.route("**/api/profile-changes/pauses", (route) =>
    route.fulfill({
      json: {
        count: 13,
        min_seconds: 35.87,
        median_seconds: 45.76,
        max_seconds: 55.96,
        drain_limit_seconds: 90,
      },
    }),
  );
  await page.route(`**/api/profile-changes/${changeId}`, (route) =>
    route.fulfill({ json: change }),
  );
  await page.route("**/api/activity*", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            seq: 10,
            created_at: now,
            actor: "fixture-operator",
            experiment_id: expId,
            action: "profile_change_completed",
            detail: "serial → concurrent",
          },
        ],
        next_cursor: null,
      },
    }),
  );
  await page.route("**/api/calibration", (route) =>
    route.fulfill({
      json: {
        status: "frozen_for_test",
        calibrated: true,
        reason: null,
        updated_at: now,
        campaign: "fixture",
        planned_trials: 1,
        recorded_trials: 1,
        profiles: {},
        error_limits: { p95_ttft_ms: 0.15, completed_requests_per_second: 0.1 },
        minimum_coverage: 0.8,
        candidate_evaluations: [],
        trial_outcomes: [],
      },
    }),
  );
  await page.route("**/api/scenarios/sources", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/scenarios?*", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route(`**/api/scenarios/${scenarioId}`, (route) =>
    route.fulfill({ json: scenario }),
  );

  await page.goto("/servicio");
  await page
    .getByRole("button", { name: "Cambiar a Concurrente (4 sec.)" })
    .click();
  await expect(page.getByText("1 → 4", { exact: true })).toBeVisible();
  await expect(
    page.getByText("36–56 s · mediana 46 s · 13 cambios", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("90 s", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Ver escenario" }),
  ).toHaveAttribute("href", `/gemelo?id=${expId}&scenario=${scenarioId}`);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.goto("/actividad");
  await page.locator("tbody button.row-link").first().click();
  const detail = page.getByRole("region", { name: "Detalle de la acción" });
  await expect(detail).toContainText("Serial (1 sec.) → Concurrente (4 sec.)");
  await expect(detail).toContainText(scenarioId);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await detail.getByRole("link", { name: "Ver escenario" }).click();
  await expect(page).toHaveURL(new RegExp(`scenario=${scenarioId}`));
  await expect(
    page.getByRole("heading", { name: "Cambiar a Concurrente (4 sec.)" }),
  ).toBeVisible();
});
