import { access } from "../../../lib/access";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

/** Streams the assistant's NDJSON answer; the generic proxy buffers JSON with a short timeout. */
export async function POST(request: Request) {
  const session = await access();
  if (session.status !== 200)
    return Response.json(
      { code: session.status === 401 ? "unauthenticated" : "forbidden" },
      { status: session.status, headers },
    );
  if (request.headers.get("origin") !== process.env.BETTER_AUTH_URL)
    return Response.json({ code: "foreign_origin" }, { status: 403, headers });
  const body = await request.text();
  if (body.length > 16384)
    return Response.json({ code: "request_too_large" }, { status: 413, headers });
  try {
    const upstream = await fetch(
      new URL("/api/v1/assistant", process.env.TWIN_BACKEND_URL),
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.TWIN_INTERNAL_TOKEN}`,
          "X-Actor-ID": session.user!.id,
          "Content-Type": "application/json",
        },
        body,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(180_000)]),
      },
    );
    if (!upstream.ok || !upstream.body)
      return Response.json(await upstream.json(), {
        status: upstream.status,
        headers,
      });
    return new Response(upstream.body, {
      headers: { ...headers, "Content-Type": "application/x-ndjson" },
    });
  } catch {
    return Response.json(
      {
        code: "backend_unavailable",
        message: "No se pudo contactar con el gemelo.",
      },
      { status: 503, headers },
    );
  }
}
