import { access } from "../../../lib/access";
import { operatorContext } from "../../../lib/backend";
export const dynamic = "force-dynamic";
export async function GET() {
  const result = await access();
  if (result.status !== 200)
    return Response.json(
      { code: result.status === 401 ? "unauthenticated" : "forbidden" },
      { status: result.status, headers: { "Cache-Control": "no-store" } },
    );
  try {
    const state = await operatorContext(result.user!.id);
    return Response.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json(
      { code: "backend_unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
