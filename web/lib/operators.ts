import "server-only";
import { getDatabase } from "./auth";

/** Actors written by the backend itself rather than by a signed-in operator. */
const systemActors: Record<string, string> = {
  "local-campaign": "Campaña local",
  twin: "Gemelo",
  cleanup: "Limpieza automática",
};

/** Maps stored actor ids to display names with one query per page. */
export function actorNames(ids: Iterable<string>): Record<string, string> {
  const users = [...new Set(ids)].filter((id) => id && !systemActors[id]);
  const found = users.length
    ? (getDatabase()
        .prepare(
          `SELECT id, name FROM user WHERE id IN (${users.map(() => "?").join(",")})`,
        )
        .all(...users) as { id: string; name: string }[])
    : [];
  const names = Object.fromEntries(found.map((u) => [u.id, u.name]));
  return Object.fromEntries(
    [...new Set(ids)].map((id) => [
      id,
      systemActors[id] ?? names[id] ?? "Operador eliminado",
    ]),
  );
}

/** Choices for filtering activity by actor: current operators first, then system actors. */
export function actorChoices(): { value: string; label: string }[] {
  const operators = getDatabase()
    .prepare(
      "SELECT user.id AS id, user.name AS name FROM twin_operator JOIN user ON user.id = twin_operator.user_id ORDER BY user.name",
    )
    .all() as { id: string; name: string }[];
  return [
    ...operators.map((u) => ({ value: u.id, label: u.name })),
    ...Object.entries(systemActors).map(([value, label]) => ({
      value,
      label,
    })),
  ];
}
