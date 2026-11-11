import { betterAuth, type BetterAuthOptions } from "better-auth";
import Database from "better-sqlite3";
import { mkdirSync, chmodSync } from "node:fs";
import path from "node:path";

export const projectRoot = path.resolve(process.cwd(), "..");
export function openAuthDatabase() {
  // SQLite is runtime state outside the web bundle; never trace it into a deployment.
  const location = path.resolve(
    /* turbopackIgnore: true */
    projectRoot,
    process.env.TWIN_AUTH_DATABASE ?? "storage/auth.sqlite",
  );
  mkdirSync(path.dirname(location), { recursive: true, mode: 0o700 });
  const database = new Database(location);
  chmodSync(location, 0o600);
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  database.pragma("busy_timeout = 5000");
  return database;
}

export function authOptions(database: Database.Database, provisioning = false) {
  const secret = process.env.BETTER_AUTH_SECRET;
  const baseURL = process.env.BETTER_AUTH_URL;
  if (!secret || secret.length < 32 || !baseURL)
    throw new Error("Configure Better Auth before starting");
  return {
    appName: "LLM Inference Twin",
    baseURL,
    secret,
    trustedOrigins: [new URL(baseURL).origin],
    database,
    emailAndPassword: {
      enabled: true,
      disableSignUp: !provisioning,
      autoSignIn: false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },
    session: {
      expiresIn: 60 * 60 * 8,
      disableSessionRefresh: true,
      cookieCache: { enabled: false },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: { "/sign-in/email": { window: 60, max: 20 } },
    },
  } satisfies BetterAuthOptions;
}

export function createAuth(database: Database.Database, provisioning = false) {
  return betterAuth(authOptions(database, provisioning));
}
