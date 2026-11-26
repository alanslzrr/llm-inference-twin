/** Explicit native integration run; requires the owned stack restart harness and local operator. */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import path from "node:path";
const evidence = path.resolve("../.local/evidence/cp06");
const terminal = new Set(["completed", "cancelled", "failed", "interrupted"]);
const previous = process.env.CP06_REUSE_COMPLETED
  ? JSON.parse(
      readFileSync(
        path.join(evidence, "native-validation-sequential-start.json"),
        "utf8",
      ),
    )
  : null;
const report: Record<string, unknown> = previous
  ? { reused_completed: process.env.CP06_REUSE_COMPLETED }
  : {};
function save() {
  writeFileSync(
    path.join(evidence, "native-validation.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
}
async function detail(page: Page, id: string) {
  const response = await page.request.get(`/api/experiments/${id}`);
  expect(response.ok()).toBeTruthy();
  return response.json();
}
async function start(page: Page, speed: string) {
  await page.getByRole("button", { name: "Revisar carga" }).click();
  await expect(page.getByText("82 de 132 compatibles")).toBeVisible();
  await page.getByRole("button", { name: new RegExp(`^×${speed} · `) }).click();
  await page.getByRole("checkbox").check();
  await page.screenshot({
    path: path.join(evidence, "native-before-start.png"),
    fullPage: true,
  });
  console.log("Reviewed load", speed);
  await expect(
    page.getByRole("button", { name: "Iniciar experimento" }),
  ).toBeEnabled();
  const requestPromise = page.waitForRequest(
    (r) =>
      r.method() === "POST" && new URL(r.url()).pathname === "/api/experiments",
  );
  const responsePromise = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/api/experiments",
  );
  await page.getByRole("button", { name: "Iniciar experimento" }).click();
  const [request, response] = await Promise.all([
    requestPromise,
    responsePromise,
  ]);
  expect(response.status()).toBe(202);
  const operation = await response.json();
  return {
    id: operation.experiment_id as string,
    key: request.headers()["idempotency-key"],
    body: request.postDataJSON(),
  };
}
test("native complete replay, durable stop and stack restart never duplicate a run", async ({
  page,
}) => {
  const credentials = readFileSync(
    path.resolve("../.local/operator-initial.txt"),
    "utf8",
  );
  const email = credentials.match(/^Correo: (.+)$/m)![1],
    password = credentials.match(/^Contraseña: (.+)$/m)![1];
  expect(
    (
      await page.request.post("/api/auth/sign-in/email", {
        data: { email, password },
        headers: { Origin: "http://127.0.0.1:3000" },
      })
    ).ok(),
  ).toBeTruthy();
  const actor = (await (await page.request.get("/api/system")).json()).actor_id;
  await page.goto("/experimentos");
  const completed = previous
    ? previous.completed_request
    : await start(page, "2");
  if (previous) {
    expect(completed.id).toBe(process.env.CP06_REUSE_COMPLETED);
    expect((await detail(page, completed.id)).state).toBe("completed");
    await page.goto(`/experimentos?id=${completed.id}`);
  }
  report.completed_request = completed;
  report.actor = actor;
  report.stage = "complete trial running";
  save();
  const headers = {
    Origin: "http://127.0.0.1:3000",
    "Idempotency-Key": completed.key,
  };
  const repeated = await page.request.post("/api/experiments", {
    data: completed.body,
    headers,
  });
  expect(repeated.status()).toBe(202);
  expect((await repeated.json()).experiment_id).toBe(completed.id);
  if (!previous) {
    expect(
      (
        await page.request.post("/api/experiments", {
          data: completed.body,
          headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
        })
      ).status(),
    ).toBe(409);
  }
  await expect(page).toHaveURL(new RegExp(completed.id));
  await page.reload();
  await expect(
    page.getByText(completed.id.slice(0, 8), { exact: true }).first(),
  ).toBeVisible();
  await expect
    .poll(async () => terminal.has((await detail(page, completed.id)).state), {
      timeout: 420000,
      intervals: [3000],
    })
    .toBe(true);
  report.completed = await detail(page, completed.id);
  save();
  expect((report.completed as { state: string }).state).toBe("completed");
  expect((report.completed as { resolved: number }).resolved).toBe(82);
  await expect(
    page.getByRole("status").filter({ hasText: /^Completado$/ }),
  ).toBeVisible({ timeout: 10000 });
  await page.screenshot({
    path: path.join(evidence, "native-completed.png"),
    fullPage: true,
  });
  // The second run is intentional and has a new key.
  const stopped = await start(page, "1");
  report.stopped_request = stopped;
  report.stage = "stop trial running";
  save();
  await expect
    .poll(async () => (await detail(page, stopped.id)).resolved, {
      timeout: 180000,
      intervals: [1000],
    })
    .toBeGreaterThanOrEqual(3);
  const restartMarker = path.join(evidence, "restart-complete");
  if (existsSync(restartMarker)) unlinkSync(restartMarker);
  writeFileSync(path.join(evidence, "restart-stack"), "restart");
  await expect
    .poll(() => existsSync(restartMarker), { timeout: 30000 })
    .toBe(true);
  await expect(async () =>
    expect((await page.request.get("/api/health")).status()).toBe(200),
  ).toPass({ timeout: 30000 });
  const again = await page.request.post("/api/experiments", {
    data: stopped.body,
    headers: {
      Origin: "http://127.0.0.1:3000",
      "Idempotency-Key": stopped.key,
    },
  });
  expect(again.status()).toBe(202);
  expect((await again.json()).experiment_id).toBe(stopped.id);
  await page.goto(`/experimentos?id=${stopped.id}`);
  const stopResponse = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      r.url().endsWith(`/experiments/${stopped.id}/stop`),
  );
  await page.getByRole("button", { name: "Detener envíos" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.getByRole("button", { name: "Confirmar parada" }).click();
  const accepted = await stopResponse;
  expect(accepted.status()).toBe(202);
  report.stop_operation = await accepted.json();
  save();
  const stopKey = accepted.request().headers()["idempotency-key"];
  const duplicateStop = await page.request.post(
    `/api/experiments/${stopped.id}/stop`,
    {
      data: {},
      headers: { Origin: "http://127.0.0.1:3000", "Idempotency-Key": stopKey },
    },
  );
  expect((await duplicateStop.json()).id).toBe(
    (report.stop_operation as { id: string }).id,
  );
  await page.reload();
  await expect
    .poll(async () => terminal.has((await detail(page, stopped.id)).state), {
      timeout: 210000,
      intervals: [2000],
    })
    .toBe(true);
  report.stopped = await detail(page, stopped.id);
  expect((report.stopped as { state: string }).state).toBe("cancelled");
  const operation = await (
    await page.request.get(
      `/api/operations/${(report.stop_operation as { id: string }).id}`,
    )
  ).json();
  expect(operation.state).toBe("completed");
  const events = await (
    await page.request.get(`/api/experiments/${stopped.id}/requests?limit=200`)
  ).json();
  expect(events.items.length).toBe(82);
  expect(
    events.items.some((e: { state: string }) => e.state === "not_sent"),
  ).toBe(true);
  const activity = await (
    await page.request.get(`/api/activity?experiment_id=${stopped.id}`)
  ).json();
  expect(
    activity.items.filter((e: { action: string }) => e.action === "accepted")
      .length,
  ).toBe(1);
  expect(
    activity.items.every((e: { actor: string }) => e.actor === actor),
  ).toBe(true);
  report.activity = activity;
  report.stop_operation_final = operation;
  report.stage = "validated";
  save();
  await expect(
    page.getByRole("status").filter({ hasText: /^Detenido$/ }),
  ).toBeVisible({ timeout: 10000 });
  await page.screenshot({
    path: path.join(evidence, "native-stopped.png"),
    fullPage: true,
  });
});
