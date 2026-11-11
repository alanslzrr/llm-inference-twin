import { getMigrations } from "better-auth/db/migration";
import { readFileSync, writeFileSync, mkdirSync, unlinkSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import {
  authOptions,
  createAuth,
  openAuthDatabase,
  projectRoot,
} from "../lib/auth-core";

const [command = "migrate", email, name = "Operador"] = process.argv.slice(2);
const db = openAuthDatabase();
try {
  if (command === "migrate") {
    const plan = await getMigrations(authOptions(db));
    if (plan.schemaProblems.length || plan.unsafeChanges.length)
      throw new Error("Review the migration plan before applying");
    await plan.runMigrations();
    db.exec(readFileSync(path.resolve("migrations/001-operators.sql"), "utf8"));
    console.log("Better Auth and operator schema ready.");
  } else if (command === "create") {
    if (!email) throw new Error("Usage: pnpm auth create email name");
    const output = path.resolve(projectRoot, ".local/operator-initial.txt");
    const password = randomBytes(24).toString("base64url");
    // Exclusive write prevents replacing an existing operator credential file.
    mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 });
    const existing = db
      .prepare("SELECT id FROM user WHERE email = ?")
      .get(email.toLowerCase());
    if (existing) throw new Error("User already exists; use grant or revoke");
    writeFileSync(
      output,
      `Correo: ${email}\nContraseña: ${password}\nAcceso: ${process.env.BETTER_AUTH_URL}/acceso\n`,
      { mode: 0o600, flag: "wx" },
    );
    let result;
    try {
      result = await createAuth(db, true).api.signUpEmail({
        body: { email, name, password },
      });
    } catch (error) {
      unlinkSync(output);
      throw error;
    }
    db.prepare(
      "INSERT INTO twin_operator(user_id, granted_at) VALUES (?, ?)",
    ).run(result.user.id, new Date().toISOString());
    console.log(`Operator created. Credentials saved privately to ${output}`);
  } else if (command === "list") {
    console.table(
      db
        .prepare(
          "SELECT u.id, u.email, u.name FROM user u JOIN twin_operator o ON o.user_id = u.id",
        )
        .all(),
    );
  } else if (command === "grant" || command === "revoke") {
    const user = db
      .prepare("SELECT id FROM user WHERE email = ?")
      .get(email?.toLowerCase()) as { id: string } | undefined;
    if (!user) throw new Error("User not found");
    if (command === "grant")
      db.prepare("INSERT OR IGNORE INTO twin_operator VALUES (?, ?)").run(
        user.id,
        new Date().toISOString(),
      );
    else
      db.transaction(() => {
        db.prepare("DELETE FROM twin_operator WHERE user_id = ?").run(user.id);
        db.prepare("DELETE FROM session WHERE userId = ?").run(user.id);
      })();
    console.log(`Operator access: ${command}`);
  } else throw new Error("Commands: migrate, create, list, grant, revoke");
} finally {
  db.close();
}
