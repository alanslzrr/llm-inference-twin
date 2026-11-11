import "server-only";
import type { components } from "./api.generated";

type SystemStatus = components["schemas"]["SystemStatus"];

export async function backendAvailable(): Promise<boolean> {
  const token = process.env.TWIN_INTERNAL_TOKEN;
  const base = process.env.TWIN_BACKEND_URL;
  if (!token || !base) return false;
  try {
    const response = await fetch(new URL("/api/v1/system", base), {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return false;
    const body: Partial<SystemStatus> = await response.json();
    return body.api_version === "1" && body.status === "ok";
  } catch {
    return false;
  }
}

export async function operatorContext(actorId: string) {
  const token = process.env.TWIN_INTERNAL_TOKEN;
  const base = process.env.TWIN_BACKEND_URL;
  if (!token || !base) throw new Error("Backend not configured");
  const response = await fetch(new URL("/api/v1/operator-context", base), {
    headers: { Authorization: `Bearer ${token}`, "X-Actor-ID": actorId },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(2000),
  });
  if (!response.ok) throw new Error("Backend unavailable");
  const state: components["schemas"]["OperatorContext"] = await response.json();
  if (
    state.actor_id !== actorId ||
    state.api_version !== "1" ||
    state.status !== "ok"
  )
    throw new Error("Invalid backend contract");
  return state;
}
