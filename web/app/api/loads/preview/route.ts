import { experimentProxy } from "../../../../lib/experiment-proxy";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  return experimentProxy(request, ["loads", "preview"]);
}
