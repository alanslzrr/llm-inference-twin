/** Read-only audit of the prepared campaign and completed native admission trials. */
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import Database from "better-sqlite3";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
const root = path.resolve("..");
const evidence = path.join(root, ".local/evidence/cp08");
test("native calibration status preserves admission evidence without enabling forecasts", async ({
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
  const published = JSON.parse(
    readFileSync(path.join(root, "storage/calibration/status.json"), "utf8"),
  );
  const response = await page.request.get("/api/calibration");
  expect(response.status()).toBe(200);
  const status = await response.json();
  expect(status.quality).toBe("valid");
  expect(status.status).toBe("campaign_incomplete");
  expect(status.calibrated).toBe(false);
  expect(status.test_reserved).toBe(true);
  expect(status.recorded_trials).toBe(2);
  expect(status.planned_trials).toBe(26);
  expect(status.trial_outcomes).toEqual(published.trial_outcomes);
  const db = new Database(
    path.join(root, "storage/experiments/experiments.sqlite"),
    { readonly: true },
  );
  try {
    for (const trial of status.trial_outcomes) {
      const row = db
        .prepare("SELECT state, result FROM experiments WHERE id=?")
        .get(trial.run_id) as { state: string; result: string };
      const record = JSON.parse(
        readFileSync(
          path.join(root, "storage/experiments/runs", trial.run_id, "run.json"),
          "utf8",
        ),
      );
      expect(row.state).toBe("completed");
      expect(JSON.parse(row.result)).toEqual(record.replay.summary);
      expect(record.replay.summary.windows[0].evaluable).toBe(true);
      expect(record.replay.summary.completed).toBe(107);
      const windows = await page.request.get(
        `/api/experiments/${trial.run_id}/windows`,
      );
      expect((await windows.json()).items).toEqual(
        record.replay.summary.windows,
      );
    }
  } finally {
    db.close();
  }
  await page.goto("/gemelo");
  await expect(
    page.getByText("Campaña incompleta", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/No hay predicciones habilitadas/)).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "Pendientes", exact: true }),
  ).toHaveCount(6);
  for (const trial of status.trial_outcomes) {
    await expect(
      page.getByRole("link", { name: `Revisar ejecución ${trial.run_id}` }),
    ).toBeVisible();
  }
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  mkdirSync(evidence, { recursive: true });
  await page.screenshot({
    path: path.join(evidence, "native-calibration-desktop.png"),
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
    path: path.join(evidence, "native-calibration-mobile.png"),
    fullPage: true,
  });
});
