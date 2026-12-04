/** Live twin policy on a reserved test load: start serial, follow the first boundary forecast. */
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
const root = path.resolve("..");
const evidence = path.join(root, ".local/evidence/cp11");
const origin = { Origin: "http://127.0.0.1:3000" };
const terminal = ["completed", "cancelled", "failed", "interrupted"];
const load = process.env.TWIN_POLICY_LOAD ?? "test-day2-medium";
const loadLabels: Record<string, string> = {
  "test-day2-medium": "Test · política en vivo · media",
  "test-day2-high-low": "Test · política en vivo · alta→baja",
};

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

test(`the twin's boundary forecast decides the profile live on ${load}`, async ({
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

  await page.goto("/experimentos");
  await page.getByRole("combobox", { name: "Carga" }).click();
  await page.getByRole("option", { name: loadLabels[load] ?? load }).click();
  await page.getByRole("button", { name: "Revisar carga" }).click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Iniciar experimento" }).click();
  await page.waitForURL(/id=/);
  const run = new URL(page.url()).searchParams.get("id")!;

  // The first forecast closes window 1 at 600 s, from what the serial engine served.
  const first = await until(
    async () => ({
      forecasts: await json(`/api/experiments/${run}/forecasts`),
      experiment: await json(`/api/experiments/${run}`),
    }),
    ({ forecasts, experiment }) =>
      terminal.includes(experiment.state) ||
      (Array.isArray(forecasts) &&
        forecasts.some((x) => x.segment === 0 && x.index === 1)),
  );
  expect(terminal).not.toContain(first.experiment.state);
  const forecast = first.forecasts.find(
    (x: { segment: number; index: number }) => x.segment === 0 && x.index === 1,
  );
  expect(forecast.current_profile).toBe("serial");
  await page.goto("/servicio");
  const region = page.getByRole("region", {
    name: "Previsión de la próxima ventana",
  });
  await expect(region).toBeVisible();
  const advice = forecast.recommendation;
  type Change = {
    id: string;
    state: string;
    forecast_index: number | null;
    result?: { evaluation?: unknown };
  };
  let change: Change | null = null;
  if (advice.decision === "change") {
    const targetLabel =
      advice.profile === "concurrent"
        ? "Concurrente (4 sec.)"
        : advice.profile === "serial"
          ? "Serial (1 sec.)"
          : String(advice.profile);
    await region
      .getByLabel(`Autorizo reiniciar el motor con el perfil ${targetLabel}.`)
      .check();
    const changeResponse = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === "/api/profile-changes",
    );
    await region
      .getByRole("button", { name: `Aplicar ${targetLabel}` })
      .click();
    const created = await changeResponse;
    expect(created.status()).toBe(202);
    const id = (await created.json()).id as string;
    await expect(
      page.getByRole("region", { name: "Seguimiento del cambio" }),
    ).toBeVisible();
    await audit(page, `${load}-change`);
    const applied: Change = await until(
      () => json(`/api/profile-changes/${id}`),
      (c) => terminal.includes(c.state),
    );
    expect(applied.state).toBe("completed");
    expect(applied.forecast_index).toBe(1);
    change = applied;
  } else {
    await audit(page, `${load}-kept`);
  }

  const finished = await until(
    () => json(`/api/experiments/${run}`),
    (r) => terminal.includes(r.state),
  );
  expect(finished.state).toBe("completed");
  if (change) {
    const id = change.id;
    change = await until(
      () => json(`/api/profile-changes/${id}`),
      (c) => !!c.result?.evaluation,
    );
  }
  writeFileSync(
    path.join(evidence, `live-${load}.json`),
    JSON.stringify({ run, forecast, change, experiment: finished }, null, 2),
  );
  await page.goto(`/actividad?id=${run}`);
  await expect(
    page
      .getByRole("cell", { name: "Previsión del gemelo", exact: true })
      .first(),
  ).toBeVisible();
});
