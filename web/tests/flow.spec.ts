import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
const evidence = path.resolve("../.local/evidence/flow");
const id = "00000000-0000-4000-8000-000000000021";

async function login(page: Page) {
  const { password } = JSON.parse(
    readFileSync(
      path.resolve("../.local/evidence/cp02/test-fixture.json"),
      "utf8",
    ),
  ) as { password: string };
  expect(
    (
      await page.request.post("/api/auth/sign-in/email", {
        data: { email: "operador@test.local", password },
        headers: { Origin: "http://127.0.0.1:3100" },
      })
    ).ok(),
  ).toBeTruthy();
}

const experiment = {
  schema_version: "1",
  id,
  actor: "operador@test.local",
  input: { profile: "serial", speed_multiplier: 1 },
  state: "completed",
  phase: "done",
  stop_requested: false,
  resolved: 5,
  created_at: new Date(Date.now() - 60_000).toISOString(),
  updated_at: new Date().toISOString(),
  result: null,
  reason: null,
};

/** Four requests on one sequence, a pause to switch to four, and one more that times out. */
const request = (
  row: number,
  sent: number,
  first: number | null,
  finished: number,
  state = "completed",
) => [
  { kind: "scheduled", t_ms: sent, row, input_tokens: 400, output_tokens: 20 },
  { kind: "sent", t_ms: sent, row },
  ...(first === null ? [] : [{ kind: "first_token", t_ms: first, row }]),
  {
    kind: "finished",
    t_ms: finished,
    row,
    state,
    ttft_ms: first === null ? null : first - sent,
    duration_ms: finished - sent,
  },
];
const entries = [
  {
    kind: "start",
    t_ms: 0,
    at: experiment.created_at,
    profile: "serial",
    slots: 1,
    requests: 5,
    duration_ms: 12_000,
  },
  ...request(1, 0, 800, 2200),
  ...request(2, 1000, 2600, 3500),
  ...request(3, 2000, 3900, 4600),
  ...request(4, 3000, 4800, 5200),
  { kind: "paused", t_ms: 5500 },
  { kind: "profile", t_ms: 6200, profile: "concurrent", slots: 4 },
  { kind: "resumed", t_ms: 6500, shift_ms: 1000, engine_changed: true },
  ...request(5, 7000, null, 11_000, "timeout"),
]
  .sort((a, b) => a.t_ms - b.t_ms)
  .map((e, i) => ({ seq: i + 1, ...e }));

async function mock(page: Page) {
  await page.route("**/api/experiments?*", (route) =>
    route.fulfill({ json: { items: [experiment], next_cursor: null } }),
  );
  await page.route(`**/api/experiments/${id}`, (route) =>
    route.fulfill({ json: experiment }),
  );
  await page.route(`**/api/experiments/${id}/forecasts`, (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route(`**/api/experiments/${id}/lifecycle*`, (route) =>
    route.fulfill({
      json: {
        experiment_id: id,
        state: "completed",
        phase: "done",
        source: "recorded",
        observed_at: new Date().toISOString(),
        start_at: experiment.created_at,
        now_ms: null,
        total: entries.length,
        next_after: entries.length,
        complete: true,
        items: entries,
      },
    }),
  );
}

test("the flow replays a recorded run through queue, engine and answers on any screen", async ({
  page,
}) => {
  mkdirSync(evidence, { recursive: true });
  await login(page);
  await mock(page);
  await page.goto(`/flujo?id=${id}`);
  const flow = page.getByRole("region", { name: "Flujo de inferencia" });
  await expect(flow).toContainText("Grabado");
  await page.getByRole("button", { name: "Pausar" }).click();
  const moment = page.getByRole("slider", { name: "Momento del ensayo" });

  // At 2,5 s request 2 holds the only sequence and request 3 waits.
  await moment.fill("2500");
  await expect(flow).toContainText("3/5 enviadas");
  await expect(flow).toContainText("1 en espera");
  await expect(flow).toContainText("1/1 secuencias");
  await expect(flow).toContainText("1 completadas");
  // Under 10 s of replay there is too little to give an arrival rate.
  await expect(flow).toContainText("llegan —");

  // During the pause the engine is switching profile.
  await moment.fill("6000");
  await expect(flow).toContainText("Cambiando de perfil");

  await moment.fill("12000");
  await expect(flow).toContainText("Concurrente");
  await expect(flow).toContainText("5/5 enviadas");
  // Five sends in the 11 s the replay admitted: the 1 s pause does not count.
  await expect(flow).toContainText("llegan 0,45 pet/s");
  await expect(flow).toContainText("4 completadas");
  await expect(flow).toContainText("1 sin respuesta");
  await expect(flow).toContainText("Sin respuesta a tiempo");
  await expect(
    page
      .getByRole("list", { name: "Fases del ensayo" })
      .locator('[aria-current="step"]'),
  ).toHaveText("Completado");
  await expect(page.getByRole("button", { name: "Repetir" })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await flow.screenshot({ path: path.join(evidence, "flow-light.png") });

  await page.getByRole("button", { name: "Modo oscuro" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme-motion");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await flow.screenshot({ path: path.join(evidence, "flow-dark.png") });

  // On a phone the scene stacks and nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 900 });
  await page.reload();
  await expect(flow).toContainText("5/5 enviadas", { timeout: 10_000 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({ path: path.join(evidence, "flow-phone.png") });

  // The assistant learns which run is open, only in the sections that show one.
  await page.setViewportSize({ width: 1440, height: 900 });
  const sent: Record<string, unknown>[] = [];
  await page.route("**/api/assistant", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({
      contentType: "application/x-ndjson",
      body: [
        JSON.stringify({ type: "delta", text: "Arrancó en serial." }),
        JSON.stringify({ type: "done", sources: ["ensayo abierto"] }),
        "",
      ].join("\n"),
    });
  });
  for (const section of ["flujo", "actividad"]) {
    await page.goto(`/${section}?id=${id}`);
    const island = page.getByRole("button", { name: "Pregunta al gemelo" });
    if (await island.isVisible()) await island.click();
    await page
      .getByLabel("Pregunta", { exact: true })
      .fill("¿Qué perfil tenía?");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Arrancó en serial.").last()).toBeVisible();
  }
  expect(sent).toMatchObject([
    { page: "flujo", experiment_id: id },
    { page: "actividad", experiment_id: null },
  ]);
});
