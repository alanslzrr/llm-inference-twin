import { access } from "../../../lib/access";
export const dynamic = "force-dynamic";
export async function GET() {
  const result = await access();
  return Response.json(
    result.status === 200
      ? { user: result.user }
      : {
          code: result.status === 401 ? "unauthenticated" : "forbidden",
        },
    { status: result.status, headers: { "Cache-Control": "no-store" } },
  );
}
