import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { getMigrations } from "better-auth/db/migration";
import {
  authOptions,
  createAuth,
  openAuthDatabase,
  projectRoot,
} from "../lib/auth-core";

const run = path.resolve(
  projectRoot,
  ".local/evidence/cp02",
  `test-${Date.now()}`,
);
mkdirSync(run, { recursive: true, mode: 0o700 });
Object.assign(process.env, {
  BETTER_AUTH_URL: "http://127.0.0.1:3100",
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  TWIN_AUTH_DATABASE: path.join(run, "auth.sqlite"),
  TWIN_EXPERIMENT_STORAGE: path.join(run, "experiments"),
  TWIN_CALIBRATION_STORAGE: path.join(run, "calibration"),
  TWIN_BACKEND_URL: "http://127.0.0.1:8101",
  TWIN_INTERNAL_TOKEN: randomBytes(32).toString("hex"),
  NEXT_TELEMETRY_DISABLED: "1",
});
const db = openAuthDatabase();
await (await getMigrations(authOptions(db))).runMigrations();
db.exec(readFileSync("migrations/001-operators.sql", "utf8"));
const auth = createAuth(db, true);
const password = randomBytes(24).toString("base64url");
const users: Record<string, string> = {};
for (const email of ["operador@test.local", "visitante@test.local"]) {
  const { user } = await auth.api.signUpEmail({
    body: {
      email,
      password,
      name: email.startsWith("operador") ? "Operador" : "Visitante",
    },
  });
  users[email] = user.id;
  if (email.startsWith("operador"))
    db.prepare("INSERT INTO twin_operator VALUES (?, ?)").run(
      user.id,
      new Date().toISOString(),
    );
}
db.close();
writeFileSync(
  path.resolve(projectRoot, ".local/evidence/cp02/test-fixture.json"),
  JSON.stringify({ password, users, database: process.env.TWIN_AUTH_DATABASE }),
  { mode: 0o600 },
);
const backend = spawn(
  path.resolve(projectRoot, ".venv/bin/python"),
  [
    "-m",
    "uvicorn",
    "twin.api:app",
    "--app-dir",
    "backend",
    "--host",
    "127.0.0.1",
    "--port",
    "8101",
  ],
  { cwd: projectRoot, env: process.env, stdio: "inherit" },
);
let web = startWeb();
function startWeb() {
  return spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      "3100",
    ],
    { env: process.env, stdio: "inherit" },
  );
}
// A file trigger is only available to the local test runner, never an HTTP endpoint.
const restartFile = path.resolve(
  projectRoot,
  ".local/evidence/cp02/restart-web",
);
const { unlinkSync } = await import("node:fs");
if (existsSync(restartFile)) unlinkSync(restartFile);
if (existsSync(restartFile + "-complete"))
  unlinkSync(restartFile + "-complete");
let restarting = false;
const interval = setInterval(() => {
  if (!restarting && existsSync(restartFile)) {
    restarting = true;
    unlinkSync(restartFile);
    web.once("exit", () => {
      web = startWeb();
      writeFileSync(restartFile + "-complete", "ready-to-poll");
      restarting = false;
    });
    web.kill("SIGTERM");
  }
}, 100);
async function stop() {
  clearInterval(interval);
  for (const child of [web, backend]) child.kill("SIGTERM");
  await Promise.all(
    [web, backend].map((child) =>
      child.exitCode === null
        ? new Promise<void>((resolve) => child.once("exit", () => resolve()))
        : Promise.resolve(),
    ),
  );
  process.exit(0);
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
