import { experimentProxy } from "../../../lib/experiment-proxy";
export async function GET(request: Request) {
  return experimentProxy(request, ["observation"]);
}
