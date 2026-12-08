/** Explicit local evidence audit; uses persisted experiments and one short owned live trial. */
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import Database from "better-sqlite3";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
const root = path.resolve("..");
const evidence = path.join(root, ".local/evidence/cp07");
mkdirSync(evidence, { recursive: true });
async function login(page: Page) {
  const text = readFileSync(
    path.join(root, ".local/operator-initial.txt"),
    "utf8",
  );
  const response = await page.request.post("/api/auth/sign-in/email", {
    data: {
      email: text.match(/^Correo: (.+)$/m)![1],
      password: text.match(/^Contraseña: (.+)$/m)![1],
    },
    headers: { Origin: "http://127.0.0.1:3000" },
  });
  expect(response.status()).toBe(200);
}
test("native persisted observations match SQLite and immutable replay artifacts", async ({
  page,
}) => {
  await login(page);
  const db = new Database(
    path.join(root, "storage/experiments/experiments.sqlite"),
    { readonly: true },
  );
  const report: unknown[] = [];
  try {
    const runs = db.prepare("SELECT * FROM experiments ORDER BY seq").all() as {
      id: string;
      state: string;
      result: string | null;
    }[];
    for (const run of runs) {
      const response = await page.request.get(
        `/api/experiments/${run.id}/windows`,
      );
      expect(response.status()).toBe(200);
      const windows = await response.json();
      expect(windows.items).toEqual(
        run.result ? JSON.parse(run.result).windows : [],
      );
      let cursor: string | null = null;
      const events: Record<string, unknown>[] = [];
      do {
        const response = await page.request.get(
          `/api/experiments/${run.id}/requests?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        );
        expect(response.status()).toBe(200);
        const batch: {
          items: Record<string, unknown>[];
          next_cursor: string | null;
        } = await response.json();
        events.push(...batch.items);
        cursor = batch.next_cursor;
      } while (cursor);
      const stored = (
        db
          .prepare(
            "SELECT body FROM events WHERE experiment_id=? ORDER BY seq DESC",
          )
          .all(run.id) as { body: string }[]
      ).map((r) => JSON.parse(r.body));
      expect(events).toEqual(stored);
      if (events.length) {
        const disk = readFileSync(
          path.join(root, `storage/experiments/runs/${run.id}/events.jsonl`),
          "utf8",
        )
          .trim()
          .split("\n")
          .map((x) => JSON.parse(x));
        expect(
          [...events].sort(
            (a, b) => Number(a.source_row) - Number(b.source_row),
          ),
        ).toEqual(disk.sort((a, b) => a.source_row - b.source_row));
      }
      await page.goto(`/resumen?id=${run.id}&from_s=0&to_s=300`);
      if (windows.items.length)
        await expect(
          page.getByRole("region", { name: "Ventanas medidas" }),
        ).toBeVisible();
      else await expect(page.getByText(/terminada sin resumen/)).toBeVisible();
      report.push({
        id: run.id,
        state: run.state,
        events: events.length,
        windows: windows.items,
        sqlite_and_artifacts_match: true,
      });
    }
    const id = "03785c8a-16fa-451a-b4f2-d75435eae021";
    await page.goto(`/resumen?id=${id}&from_s=0&to_s=300`);
    await expect(
      page
        .getByRole("region", { name: "Ventanas medidas" })
        .getByText("No evaluable")
        .first(),
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Ventanas medidas" }),
    ).toContainText("20.463,468");
    await page.screenshot({
      path: path.join(evidence, "native-overview.png"),
      fullPage: true,
    });
    await page.getByRole("link", { name: "Ver ejecución" }).click();
    await expect(
      page.getByRole("region", { name: "Peticiones medidas" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: /^Petición [0-9]+$/ })
      .first()
      .click();
    await expect(page.locator(".record pre")).toContainText('"usage"');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({
      path: path.join(evidence, "native-request.png"),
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
      path: path.join(evidence, "native-request-mobile.png"),
      fullPage: true,
    });
    await page
      .getByRole("navigation")
      .getByRole("link", { name: "Actividad", exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`id=${id}&from_s=0&to_s=300`));
    await expect(
      page.getByRole("link", { name: id.slice(0, 8), exact: true }).first(),
    ).toBeVisible();
    writeFileSync(
      path.join(evidence, "persisted-audit.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
  } finally {
    db.close();
  }
});
test("native live metrics identify owned profile with application running and drain after stop", async ({
  page,
}) => {
  await login(page);
  await page.goto("/experimentos");
  await page.getByRole("button", { name: "Revisar carga" }).click();
  await page.getByRole("checkbox").check();
  const responsePromise = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/api/experiments" &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Iniciar experimento" }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(202);
  const id = (await response.json()).experiment_id;
  const report: Record<string, unknown> = { experiment_id: id };
  try {
    await expect(async () => {
      const observation = await (
        await page.request.get("/api/observation")
      ).json();
      expect(observation.engine.model_verified).toBe(true);
      expect(observation.engine.effective_profile).toBe("serial");
      for (const key of ["running", "waiting", "kv_cache"]) {
        expect(observation.signals[key].quality).toBe("valid");
        expect(typeof observation.signals[key].value).toBe("number");
      }
      report.observation = observation;
    }).toPass({ timeout: 180000, intervals: [2000] });
    await page.goto(`/servicio?id=${id}`);
    const status = page.getByRole("region", { name: "Conexión" });
    await expect(status).toContainText("Motor activo");
    await expect(status).toContainText("Modelo verificado");
    await expect(
      page.getByText("Serial (1 sec.)", { exact: true }).first(),
    ).toBeVisible();
    await page.screenshot({
      path: path.join(evidence, "native-live-service.png"),
      fullPage: true,
    });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  } finally {
    const stop = await page.request.post(`/api/experiments/${id}/stop`, {
      headers: {
        Origin: "http://127.0.0.1:3000",
        "Idempotency-Key": crypto.randomUUID(),
      },
      data: {},
    });
    expect(stop.status()).toBe(202);
    await expect(async () => {
      const run = await (
        await page.request.get(`/api/experiments/${id}`)
      ).json();
      expect(["completed", "cancelled", "failed", "interrupted"]).toContain(
        run.state,
      );
      report.final_state = run.state;
      report.summary = run.result;
    }).toPass({ timeout: 180000, intervals: [2000] });
    const record = JSON.parse(
      readFileSync(
        path.join(root, `storage/experiments/runs/${id}/run.json`),
        "utf8",
      ),
    );
    expect(record.port_released).toBe(true);
    report.port_released = record.port_released;
    report.application_after = record.application_after;
    writeFileSync(
      path.join(evidence, "live-validation.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
  }
});
