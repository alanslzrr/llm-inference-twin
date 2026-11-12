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
    ).run("fixture-operator", id, "phase", `fixture-phase-${n}`, stamp);
  try {
    await page.request.post("/api/auth/sign-in/email", {
      data: { email: "operador@test.local", password: f.password },
      headers: { Origin: "http://127.0.0.1:3100" },
    });
    await page.goto(`/resumen?id=${id}&from_s=0&to_s=300`);
    await expect(
      page.getByRole("region", { name: "Ventanas medidas" }),
    ).toContainText("20.463,468");
    await expect(page.getByText("Provisional · No evaluable")).toBeVisible();
    await page.getByRole("button", { name: "Modelo", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByText("Revisión", { exact: false }).first(),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Ver peticiones y ejecución" })
      .click();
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
    await page.getByRole("button", { name: "Página siguiente" }).click();
    await expect(
      page.getByRole("button", { name: "Petición 5", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Página siguiente" }),
    ).toBeDisabled();
    await page.getByLabel("Estado de petición").selectOption("not_sent");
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
    await page.getByRole("button", { name: "Más actividad" }).click();
    await expect(
      page.getByText("fixture-phase-0", { exact: true }),
    ).toBeVisible();
    await page.getByLabel("Operador", { exact: true }).fill("unknown");
    await page.getByRole("button", { name: "Filtrar actividad" }).click();
    await expect(
      page.getByText("No hay acciones que coincidan."),
    ).toBeVisible();
    await page.getByLabel("Operador", { exact: true }).fill("");
    await page.getByRole("button", { name: "Filtrar actividad" }).click();
    await page
      .getByRole("link", { name: `Abrir ejecución ${id}` })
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
  await expect(
    page.getByText("Observación desactualizada", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("No confirmado", { exact: true })).toBeVisible();
  await expect(page.locator(".live-metrics")).toContainText("—");
  await page.unroute("**/api/observation");
  await page.route("**/api/observation", (route) =>
    route.fulfill({ status: 503, json: { code: "backend_unavailable" } }),
  );
  await page.getByRole("button", { name: "Actualizar", exact: true }).click();
  await expect(
    page.getByText("Sin conexión con el servicio de control", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".live-metrics")).toContainText(
    "Desconectado · último valor",
  );
  await page.unroute("**/api/observation");
  await page.getByRole("button", { name: "Actualizar", exact: true }).click();
  await expect(
    page.getByText("Aplicación conectada", { exact: true }),
  ).toBeVisible();
});
