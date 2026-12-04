import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import Database from "better-sqlite3";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const evidence = path.resolve("../.local/evidence/cp02");
function fixture() {
  return JSON.parse(
    readFileSync(path.join(evidence, "test-fixture.json"), "utf8"),
  ) as { password: string; users: Record<string, string>; database: string };
}
async function login(page: Page, email = "operador@test.local") {
  const response = await page.request.post("/api/auth/sign-in/email", {
    data: { email, password: fixture().password },
    headers: { Origin: "http://127.0.0.1:3100" },
  });
  expect(response.ok()).toBeTruthy();
}

test("anonymous access is denied and public signup is disabled", async ({
  page,
}) => {
  expect(
    (
      await page.request.get("/api/system", {
        headers: { "X-Actor-ID": "spoofed" },
      })
    ).status(),
  ).toBe(401);
  for (const route of [
    "resumen",
    "servicio",
    "experimentos",
    "gemelo",
    "actividad",
  ]) {
    await page.goto(`/${route}`);
    await expect(page).toHaveURL(/\/acceso/);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({
    path: path.join(evidence, "login-mobile.png"),
    fullPage: true,
  });
  const signup = await page.request.post("/api/auth/sign-up/email", {
    data: { name: "No", email: "no@test.local", password: fixture().password },
  });
  expect(signup.ok()).toBeFalsy();
  const db = new Database(fixture().database);
  expect(
    db.prepare("SELECT id FROM user WHERE email = ?").get("no@test.local"),
  ).toBeUndefined();
  db.close();
});

test("login, invalid credentials, keyboard, navigation, contrast and logout", async ({
  page,
}) => {
  await page.goto("/acceso");
  await page.getByLabel("Correo electrónico").fill("operador@test.local");
  await page
    .getByLabel("Contraseña", { exact: true })
    .fill("incorrect-password");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "incorrectos" }),
  ).toContainText("Correo o contraseña incorrectos.");
  await page.screenshot({
    path: path.join(evidence, "login.png"),
    fullPage: true,
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByLabel("Contraseña", { exact: true }).fill(fixture().password);
  await page.getByLabel("Contraseña", { exact: true }).press("Enter");
  await expect(page).toHaveURL(/\/resumen$/);
  await expect(page.getByRole("region", { name: "Conexión" })).toContainText(
    /Motor (activo|en reposo)/,
  );
  await page.screenshot({
    path: path.join(evidence, "overview-desktop.png"),
    fullPage: true,
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  const response = await page.request.get("/api/system", {
    headers: { "X-Actor-ID": "spoofed" },
  });
  expect((await response.json()).actor_id).toBe(
    fixture().users["operador@test.local"],
  );
  for (const label of [
    "Servicio",
    "Experimentos",
    "Gemelo",
    "Actividad",
    "Resumen",
  ]) {
    const link = page
      .getByRole("navigation")
      .getByRole("link", { name: label, exact: true });
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("heading", { name: label, exact: true, level: 1 }),
    ).toBeVisible();
    await expect(link).toHaveAttribute("aria-current", "page");
  }
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancelar" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Cerrar sesión" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  // Audit once the dialog has finished entering.
  await expect(page.getByRole("alertdialog")).toHaveCSS("opacity", "1");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Salir" }).click();
  await expect(page).toHaveURL(/\/acceso$/);
  expect((await page.request.get("/api/system")).status()).toBe(401);
});

test("valid session without operator permission cannot access data", async ({
  page,
}) => {
  await login(page, "visitante@test.local");
  expect((await page.request.get("/api/system")).status()).toBe(403);
  await page.goto("/servicio");
  await expect(page).toHaveURL(/\/sin-permiso$/);
  await expect(
    page.getByRole("heading", { name: "Sin permiso" }),
  ).toBeVisible();
});

test("expired session is rejected by API and page", async ({ page }) => {
  await login(page);
  const db = new Database(fixture().database);
  db.prepare("UPDATE session SET expiresAt = ? WHERE userId = ?").run(
    Date.now() - 60_000,
    fixture().users["operador@test.local"],
  );
  db.close();
  expect((await page.request.get("/api/system")).status()).toBe(401);
  await page.goto("/gemelo");
  await expect(page).toHaveURL(/\/acceso/);
});

test("operator revocation takes effect on an existing session", async ({
  page,
}) => {
  await login(page);
  const data = fixture();
  const db = new Database(data.database);
  db.prepare("DELETE FROM twin_operator WHERE user_id = ?").run(
    data.users["operador@test.local"],
  );
  try {
    expect((await page.request.get("/api/system")).status()).toBe(403);
  } finally {
    db.prepare("INSERT INTO twin_operator VALUES (?, ?)").run(
      data.users["operador@test.local"],
      new Date().toISOString(),
    );
    db.close();
  }
});

test("session survives a web process restart and foreign origins are rejected", async ({
  page,
}) => {
  await login(page);
  writeFileSync(path.join(evidence, "restart-web"), "restart");
  // Poll identity, not a fixed sleep: the process marker disappears before readiness.
  await expect
    .poll(async () => {
      const { existsSync } = await import("node:fs");
      return existsSync(path.join(evidence, "restart-web-complete"));
    })
    .toBe(true);
  await expect(async () => {
    expect((await page.request.get("/api/system")).status()).toBe(200);
  }).toPass({ timeout: 15_000 });
  const foreign = await page.request.post("/api/auth/sign-out", {
    headers: { Origin: "https://foreign.invalid" },
    data: {},
  });
  expect(foreign.status()).toBe(403);
  expect((await page.request.get("/api/system")).status()).toBe(200);
});

test("mobile layout, loading, disconnection and retry", async ({ page }) => {
  await login(page);
  await page.setViewportSize({ width: 390, height: 844 });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/observation", async (route) => {
    await gate;
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: '{"code":"backend_unavailable"}',
    });
  });
  await page.goto("/resumen");
  const status = page.getByRole("region", { name: "Conexión" });
  await expect(status).toContainText("Comprobando");
  release();
  await expect(status).toContainText("Sin conexión");
  await page.screenshot({
    path: path.join(evidence, "disconnected-mobile.png"),
    fullPage: true,
  });
  await page.unroute("**/api/observation");
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(status).toContainText(/Motor (activo|en reposo)/);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({
    path: path.join(evidence, "overview-mobile.png"),
    fullPage: true,
  });
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Actividad" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Actividad", exact: true }),
  ).toBeVisible();
});

test("the theme switch applies dark mode, keeps contrast and survives a reload", async ({
  page,
}) => {
  await login(page);
  await page.goto("/resumen");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Modo oscuro" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme-motion");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({ path: path.join(evidence, "theme-dark.png") });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(evidence, "theme-dark-mobile.png") });
  await page.getByRole("button", { name: "Modo claro" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});
