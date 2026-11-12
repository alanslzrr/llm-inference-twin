import { experimentProxy } from "../../../../lib/experiment-proxy";
export const dynamic = "force-dynamic";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return experimentProxy(request, ["operations", (await params).id]);
}
