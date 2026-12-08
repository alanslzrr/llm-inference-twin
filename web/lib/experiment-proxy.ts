import "server-only";
import { access } from "./access";
import { actorNames } from "./operators";

const uuid = "[0-9a-fA-F-]{36}";
const read = new RegExp(
  `^(experiments(?:/${uuid}(?:/windows|/forecasts|/lifecycle|/requests(?:/[0-9]+)?)?)?|operations/${uuid}|activity|observation|calibration|scenarios(?:/sources|/${uuid})?|profile-changes(?:/${uuid}|/pauses)?)$`,
);
const write = new RegExp(
  `^(loads/preview|experiments(?:/${uuid}/stop)?|scenarios|profile-changes)$`,
);

export async function experimentProxy(request: Request, segments: string[]) {
  const session = await access();
  const headers = { "Cache-Control": "no-store" };
  if (session.status !== 200)
    return Response.json(
      { code: session.status === 401 ? "unauthenticated" : "forbidden" },
      { status: session.status, headers },
    );
  const path = segments.join("/");
  const mutation = request.method === "POST";
  if (!(mutation ? write : read).test(path))
    return Response.json({ code: "not_found" }, { status: 404, headers });
  if (mutation && request.headers.get("origin") !== process.env.BETTER_AUTH_URL)
    return Response.json({ code: "foreign_origin" }, { status: 403, headers });
  try {
    const body = mutation ? await request.text() : undefined;
    if (body && body.length > 8192)
      return Response.json(
        { code: "request_too_large" },
        { status: 413, headers },
      );
    const target = new URL(`/api/v1/${path}`, process.env.TWIN_BACKEND_URL);
    target.search = new URL(request.url).search;
    const upstream = await fetch(target, {
      method: request.method,
      headers: {
        Authorization: `Bearer ${process.env.TWIN_INTERNAL_TOKEN}`,
        "X-Actor-ID": session.user!.id,
        "Content-Type": "application/json",
        ...(request.headers.has("idempotency-key")
          ? { "Idempotency-Key": request.headers.get("idempotency-key")! }
          : {}),
      },
      body: body || undefined,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const payload = await upstream.json();
    if (path === "activity" && upstream.ok) withActorNames(payload);
    return Response.json(payload, {
      status: upstream.status,
      headers,
    });
  } catch {
    return Response.json(
      {
        code: "backend_unavailable",
        message:
          "No se pudo confirmar la operación. Conserva la clave y reintenta.",
      },
      { status: 503, headers },
    );
  }
}

/** The backend keeps the stable actor id; the operator's name only lives in the auth database. */
function withActorNames(page: { items?: { actor?: string | null }[] }) {
  const items = page.items ?? [];
  const names = actorNames(
    items.flatMap((item) => (item.actor ? [item.actor] : [])),
  );
  for (const item of items)
    Object.assign(item, {
      actor_name: item.actor ? names[item.actor] : null,
    });
}
