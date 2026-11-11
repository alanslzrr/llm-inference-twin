import "server-only";
import { createAuth, openAuthDatabase } from "./auth-core";

let database: ReturnType<typeof openAuthDatabase> | undefined;
let auth: ReturnType<typeof createAuth> | undefined;
export function getDatabase() {
  return (database ??= openAuthDatabase());
}
export function getAuth() {
  return (auth ??= createAuth(getDatabase()));
}
export function isOperator(id: string): boolean {
  return Boolean(
    getDatabase()
      .prepare("SELECT 1 FROM twin_operator WHERE user_id = ?")
      .get(id),
  );
}
