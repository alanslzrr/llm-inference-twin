import { access } from "../../../lib/access";
import { actorChoices } from "../../../lib/operators";
export const dynamic = "force-dynamic";
export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  const session = await access();
  if (session.status !== 200)
    return Response.json(
      { code: session.status === 401 ? "unauthenticated" : "forbidden" },
      { status: session.status, headers },
    );
  return Response.json(actorChoices(), { headers });
}
