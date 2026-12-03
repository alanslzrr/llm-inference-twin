import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
const evidence = path.resolve("../.local/evidence/cp06");
function fixture() {
  return JSON.parse(
    readFileSync(
      path.resolve("../.local/evidence/cp02/test-fixture.json"),
      "utf8",
    ),
  ) as { password: string; users: Record<string, string> };
}
async function login(
  page: import("@playwright/test").Page,
  email = "operador@test.local",
) {
  expect(
    (
      await page.request.post("/api/auth/sign-in/email", {
        data: { email, password: fixture().password },
        headers: { Origin: "http://127.0.0.1:3100" },
      })
    ).ok(),
  ).toBeTruthy();
}
test("experiment mutations require a permitted session and same origin", async ({
  page,
}) => {
  for (const url of ["/api/loads/preview", "/api/profile-changes"])
    expect((await page.request.post(url, { data: {} })).status()).toBe(401);
  await login(page, "visitante@test.local");
  expect((await page.request.get("/api/experiments")).status()).toBe(403);
  await page.request.post("/api/auth/sign-out", {
    headers: { Origin: "http://127.0.0.1:3100" },
  });
  await login(page);
  expect(
    (
      await page.request.post("/api/loads/preview", {
        data: {},
        headers: { Origin: "https://foreign.invalid" },
      })
    ).status(),
  ).toBe(403);
  const rejected = await page.request.post("/api/experiments", {
    headers: {
      Origin: "http://127.0.0.1:3100",
      "Idempotency-Key": crypto.randomUUID(),
      "X-Actor-ID": "spoofed",
    },
    data: {
      preview_id: crypto.randomUUID(),
      accepted_exclusions_sha256: "a".repeat(64),
    },
  });
  expect(rejected.status()).toBe(404);
  // Without a replaying experiment no profile change is admitted.
  const change = await page.request.post("/api/profile-changes", {
    headers: {
      Origin: "http://127.0.0.1:3100",
      "Idempotency-Key": crypto.randomUUID(),
    },
    data: { experiment_id: crypto.randomUUID(), profile: "concurrent" },
  });
  expect(change.status()).toBe(409);
  expect((await change.json()).code).toBe("change_not_applicable");
  const events = await (await page.request.get("/api/activity")).json();
  expect(events.items[0].actor).toBe(fixture().users["operador@test.local"]);
  expect(JSON.stringify(events)).not.toContain("spoofed");
});
test("review exclusions, keyboard and mobile layout without launching a model", async ({
  page,
}) => {
  await login(page);
  await page.goto("/experimentos");
  await expect(
    page.getByRole("heading", { name: "Experimentos", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Iniciar experimento" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Revisar carga" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("82 de 132 compatibles")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Iniciar experimento" }),
  ).toBeDisabled();
  await page.getByRole("checkbox").check();
  await expect(
    page.getByRole("button", { name: "Iniciar experimento" }),
  ).toBeEnabled();
  // A sustained campaign load replaces the review with its own population.
  await page.getByRole("combobox", { name: "Carga" }).click();
  await page.getByRole("option", { name: "Ajuste · media" }).click();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await page.getByRole("button", { name: "Revisar carga" }).click();
  await expect(page.getByText(/^Ajuste · /)).toBeVisible();
  await expect(page.getByRole("button", { name: "×1 · 1200 s" })).toBeVisible();
  await page.getByRole("checkbox").check();
  // Audit once the start button has faded to its enabled state.
  await expect(
    page.getByRole("button", { name: "Iniciar experimento" }),
  ).toHaveCSS("opacity", "1");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  mkdirSync(evidence, { recursive: true });
  await page.screenshot({
    path: path.join(evidence, "experiments-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({
    path: path.join(evidence, "experiments-mobile.png"),
    fullPage: true,
  });
});

test("an uncertain start retains its key on reload; a definitive rejection releases the form", async ({
  page,
}) => {
  await login(page);
  const requests: { key: string; body: unknown }[] = [];
  await page.route("**/api/experiments", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    requests.push({
      key: route.request().headers()["idempotency-key"],
      body: route.request().postDataJSON(),
    });
    await route.fulfill({
      status: requests.length === 1 ? 503 : 422,
      contentType: "application/json",
      body: JSON.stringify({
        code: requests.length === 1 ? "backend_unavailable" : "invalid_request",
        message: "Carga rechazada",
      }),
    });
  });
  await page.goto("/experimentos");
  await page.getByRole("button", { name: "Revisar carga" }).click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Iniciar experimento" }).click();
  await expect(
    page.getByRole("button", { name: "Reintentar solicitud" }),
  ).toBeEnabled();
  await page.reload();
  await page.getByRole("button", { name: "Reintentar solicitud" }).click();
  await expect(
    page.getByRole("button", { name: "Iniciar experimento" }),
  ).toBeDisabled();
  expect(requests.length).toBe(2);
  expect(requests[1]).toEqual(requests[0]);
  await expect(
    page.getByRole("alert").filter({ hasText: "Carga rechazada" }),
  ).toContainText("Carga rechazada");
  await expect(
    page.getByRole("button", { name: "Revisar carga" }),
  ).toBeEnabled();
});

test("stopping an active experiment requires confirmation in an alertdialog", async ({
  page,
}) => {
  await login(page);
  const id = "00000000-0000-4000-8000-000000000006";
  const now = new Date().toISOString();
  const running = {
    schema_version: "1",
    id,
    actor: "operador@test.local",
    input: { profile: "serial", speed_multiplier: 1 },
    state: "running",
    phase: "replaying",
    stop_requested: false,
    resolved: 5,
    created_at: now,
    updated_at: now,
    result: null,
    reason: null,
  };
  let stops = 0;
  let stopKey: string | undefined;
  await page.route("**/api/experiments?*", (route) =>
    route.fulfill({ json: { items: [running], next_cursor: null } }),
  );
  await page.route(`**/api/experiments/${id}`, (route) =>
    route.fulfill({ json: running }),
  );
  await page.route(`**/api/experiments/${id}/windows*`, (route) =>
    route.fulfill({
      json: {
        ready: false,
        valid_replay: false,
        observed_at: now,
        reason: "En curso",
        items: [],
      },
    }),
  );
  await page.route(`**/api/experiments/${id}/requests*`, (route) =>
    route.fulfill({ json: { items: [], next_cursor: null } }),
  );
  await page.route("**/api/activity*", (route) =>
    route.fulfill({ json: { items: [], next_cursor: null } }),
  );
  await page.route(`**/api/experiments/${id}/stop`, (route) => {
    stops += 1;
    stopKey = route.request().headers()["idempotency-key"];
    return route.fulfill({
      status: 202,
      json: { id: crypto.randomUUID(), state: "stopping", experiment_id: id },
    });
  });
  await page.goto(`/experimentos?id=${id}`);
  await page.getByRole("button", { name: "Detener envíos" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancelar" })).toBeFocused();
  await expect(dialog).toHaveCSS("opacity", "1");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(stops).toBe(0);
  await page.getByRole("button", { name: "Detener envíos" }).click();
  await page.getByRole("button", { name: "Confirmar parada" }).click();
  await expect(dialog).toBeHidden();
  expect(stops).toBe(1);
  expect(stopKey).toBeTruthy();
});
