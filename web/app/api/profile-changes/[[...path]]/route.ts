import { experimentProxy } from "../../../../lib/experiment-proxy";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ path?: string[] }> };
export async function GET(request: Request, context: Context) {
  return experimentProxy(request, [
    "profile-changes",
    ...((await context.params).path ?? []),
  ]);
}
export const POST = GET;
