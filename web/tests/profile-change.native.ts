/** Authorized serial → concurrent change during a real replay, followed until its evaluation. */
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
const root = path.resolve("..");
const evidence = path.join(root, ".local/evidence/cp10");
const origin = { Origin: "http://127.0.0.1:3000" };
const terminal = ["completed", "cancelled", "failed", "interrupted"];

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean) {
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}

async function audit(page: Page, name: string) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({
    path: path.join(evidence, `${name}-desktop.png`),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: path.join(evidence, `${name}-mobile.png`),
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 1060 });
}

test("a recommended profile change is confirmed, applied, verified and evaluated", async ({
  page,
}) => {
  test.setTimeout(45 * 60 * 1000);
  mkdirSync(evidence, { recursive: true });
  const credentials = readFileSync(
    path.join(root, ".local/operator-initial.txt"),
    "utf8",
  );
  const login = await page.request.post("/api/auth/sign-in/email", {
    data: {
      email: credentials.match(/^Correo: (.+)$/m)![1],
      password: credentials.match(/^Contraseña: (.+)$/m)![1],
    },
    headers: origin,
  });
  expect(login.status()).toBe(200);
  const json = async (url: string) => (await page.request.get(url)).json();

  // Start a sustained serial replay from the interface.
  await page.goto("/experimentos");
  await page.getByRole("combobox", { name: "Carga" }).click();
  await page.getByRole("option", { name: "Ajuste · media" }).click();
  await page.getByRole("button", { name: "Revisar carga" }).click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Iniciar experimento" }).click();
  await page.waitForURL(/id=/);
  const run = new URL(page.url()).searchParams.get("id")!;

  // Five minutes of replay on the serial profile before deciding.
  const replaying = await until(
    () => json(`/api/activity?experiment_id=${run}&action=phase&limit=50`),
    (page) =>
      page.items.some((a: { detail: string }) => a.detail === "replaying"),
  );
  const since = Date.parse(
    replaying.items.find((a: { detail: string }) => a.detail === "replaying")
      .created_at,
  );
  const observation = await json("/api/observation");
  expect(observation.engine.effective_profile).toBe("serial");
  expect(observation.active_experiment_id).toBe(run);
  await page.waitForTimeout(Math.max(0, since + 300_000 - Date.now()));

  // The twin recommends concurrent for a +40 % surge on the measured load.
  const sources = (await json("/api/scenarios/sources")).filter(
    (s: { role: string; profile: string }) =>
      s.role === "tuning" && s.profile === "serial",
  );
  let source = null;
  for (const candidate of sources) {
    const scenario = await page.request.post("/api/scenarios", {
      headers: origin,
      data: {
        source_run_id: candidate.run_id,
        current_profile: "serial",
        load_factor: 1.4,
        change_start_s: 300,
        change_seconds: 300,
      },
    });
    if ((await scenario.json()).recommendation.decision === "change") {
      source = candidate;
      break;
    }
  }
  expect(source).not.toBeNull();
  await page.goto("/gemelo");
  const form = page.getByRole("region", { name: "Escenarios y recomendación" });
  await expect(
    form.getByRole("button", { name: "Calcular escenario" }),
  ).toBeEnabled();
  await form.getByRole("combobox", { name: "Carga registrada" }).click();
  await page
    .getByRole("option", { name: new RegExp(`^${source.run_id.slice(0, 8)}`) })
    .click();
  await expect(
    form.getByRole("combobox", { name: "Perfil actual" }),
  ).toContainText("Serial");
  await form.getByRole("button", { name: "Calcular escenario" }).click();
  await expect(
    form.getByRole("heading", { name: "Cambiar a Concurrente (4 sec.)" }),
  ).toBeVisible();
  await form
    .getByLabel(
      "Autorizo reiniciar el motor con el perfil Concurrente (4 sec.).",
    )
    .check();
  await form
    .getByRole("button", { name: "Aplicar Concurrente (4 sec.)" })
    .click();
  await expect(
    form.getByRole("region", { name: "Seguimiento del cambio" }),
  ).toBeVisible();
  const change = (await json("/api/profile-changes?limit=1"))[0];
  expect(change.experiment_id).toBe(run);
  expect(change.scenario_id).not.toBeNull();

  // A second order while one is pending is rejected; a reload keeps following it.
  const second = await page.request.post("/api/profile-changes", {
    headers: { ...origin, "Idempotency-Key": crypto.randomUUID() },
    data: { experiment_id: run, profile: "concurrent" },
  });
  expect(second.status()).toBe(409);
  expect((await second.json()).code).toBe("change_pending");
  await page.reload();
  await expect(
    page.getByRole("region", { name: "Seguimiento del cambio" }),
  ).toBeVisible();
  await audit(page, "native-change-in-progress");

  const applied = await until(
    () => json(`/api/profile-changes/${change.id}`),
    (c) => terminal.includes(c.state),
  );
  expect(applied.state).toBe("completed");
  expect(applied.phases.map((p: { phase: string }) => p.phase)).toEqual([
    "accepted",
    "draining",
    "restarting",
    "verifying",
    "warming",
    "completed",
  ]);
  expect(applied.result.engine_arguments.max_num_seqs).toBe(4);
  const after = await until(
    () => json("/api/observation"),
    (o) => o.engine.effective_profile !== null,
  );
  expect(after.engine.effective_profile).toBe("concurrent");

  // The evaluation is linked when the replay closes.
  const finished = await until(
    () => json(`/api/experiments/${run}`),
    (r) => terminal.includes(r.state),
  );
  expect(finished.state).toBe("completed");
  const evaluated = await json(`/api/profile-changes/${change.id}`);
  expect(evaluated.result.evaluation.state).toBe("evaluated");
  writeFileSync(
    path.join(evidence, "native-change.json"),
    JSON.stringify({ change: evaluated, experiment: finished }, null, 2),
  );
  await page.goto("/servicio");
  await expect(
    page.getByRole("region", { name: "Evaluación posterior" }),
  ).toBeVisible();
  await audit(page, "native-change-evaluated");
});
