import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth, isOperator } from "./auth";

export async function access() {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) return { status: 401 as const, user: null };
  if (!isOperator(session.user.id)) return { status: 403 as const, user: null };
  return {
    status: 200 as const,
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
    },
  };
}
export async function requireOperator() {
  const result = await access();
  if (result.status === 401) redirect("/acceso?reason=session");
  if (result.status === 403) redirect("/sin-permiso");
  return result.user!;
}
