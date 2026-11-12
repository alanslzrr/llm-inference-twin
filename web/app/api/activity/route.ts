import { experimentProxy } from "../../../lib/experiment-proxy";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return experimentProxy(request, ["activity"]);
}
