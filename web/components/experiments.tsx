"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Results } from "./results";
import { useSearchParams } from "next/navigation";
import { useContextLink } from "../lib/observation";
import { ArrowClockwise } from "@phosphor-icons/react";
import type { components } from "../lib/api.generated";

type Experiment = components["schemas"]["Experiment"];
type Operation = components["schemas"]["Operation"];
type Activity = components["schemas"]["Activity"];
type Preview = {
  id: string;
  manifest: {
    population: {
      original: { requests: number };
      eligible: { requests: number };
      excluded: { requests: number };
      excluded_fraction: number;
    };
    artifacts: { "exclusions.jsonl": { sha256: string } };
    duration_ns: number;
    load: { name: string; partition: string; start: string; end: string };
  };
};
const loads: [string, string][] = [
  ["calibration-smoke", "Prueba breve · 500 s"],
  ["calibration-low", "Calibración · baja"],
  ["calibration-medium", "Calibración · media"],
  ["calibration-high", "Calibración · alta"],
  ["calibration-high-low", "Calibración · alta→baja"],
  ["tuning-low", "Ajuste · baja"],
  ["tuning-medium", "Ajuste · media"],
  ["tuning-high", "Ajuste · alta"],
  ["tuning-high-low", "Ajuste · alta→baja"],
];
type Pending = {
  key: string;
  body: {
    preview_id: string;
    profile: string;
    speed_multiplier: number;
    accepted_exclusions_sha256: string;
  };
};
const terminal = new Set(["completed", "failed", "cancelled", "interrupted"]);
const labels: Record<string, string> = {
  stop_requested: "Parada solicitada",
  rejected: "Solicitud rechazada",
  load_prepared: "Carga revisada",
  accepted: "Aceptado",
  running: "En ejecución",
  stopping: "Deteniendo envíos",
  draining: "Drenando solicitudes",
  completed: "Completado",
  cancelled: "Detenido",
  failed: "Fallido",
  interrupted: "Interrumpido",
  awaiting_reconciliation: "Pendiente de reconciliación",
  preparing: "Preparando",
  starting: "Arrancando motor",
  warming: "Calentando",
  replaying: "Reproduciendo carga",
  changing_profile: "Cambiando de perfil",
};
const messages: Record<string, string> = {
  service_busy:
    "El motor está ocupado o pendiente de reconciliación. Espera a que se libere.",
  idempotency_conflict:
    "Esta clave ya corresponde a otros parámetros. Revisa el ensayo aceptado.",
  load_unavailable:
    "La carga no está disponible o ha cambiado. Revisa su preparación local.",
  backend_unavailable:
    "Sin conexión. Los datos mostrados pueden estar desactualizados; reintenta con la misma solicitud.",
  exclusions_not_accepted:
    "Revisa y confirma las exclusiones antes de iniciar.",
};
class ApiFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
const outcome: Record<string, string> = {
  completed:
    "La ejecución y los contadores se han verificado. El motor está libre.",
  cancelled:
    "Se han detenido los envíos y resuelto las solicitudes pendientes. El motor está libre.",
  failed:
    "La ejecución no superó la verificación. Se conservan sus resultados y fallos.",
  interrupted:
    "La ejecución se interrumpió. Se ha verificado la liberación del motor; no se repetirá automáticamente.",
  awaiting_reconciliation:
    "No se ha podido verificar la liberación del motor. Las nuevas ejecuciones siguen bloqueadas.",
};
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  if (response.status === 401)
    window.location.replace("/acceso?reason=session");
  if (response.status === 403) window.location.replace("/sin-permiso");
  const body = await response.json();
  if (!response.ok)
    throw new ApiFailure(
      messages[body.code] ??
        body.message ??
        "No se pudo completar la operación.",
      response.status,
    );
  return body;
}
function mutation(body: unknown, key?: string): RequestInit {
  return {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    body: JSON.stringify(body),
  };
}

export function Experiments() {
  const contextLink = useContextLink();
  const search = useSearchParams();
  const contextId = search.get("id");
  const [runFilter, setRunFilter] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [load, setLoad] = useState("calibration-smoke");
  const [profile, setProfile] = useState("serial");
  const [speed, setSpeed] = useState(1);
  const [runs, setRuns] = useState<Experiment[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<Experiment | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const paged = useRef(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [loaded, setLoaded] = useState(false);
  const gate = useRef(false);
  const selectedId = selected?.id;
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const page = await api<{
        items: Experiment[];
        next_cursor: string | null;
      }>(`/api/experiments?limit=20&${runFilter}`, { signal });
      setRuns((old) =>
        paged.current
          ? [
              ...page.items,
              ...old.filter(
                (item) => !page.items.some((fresh) => fresh.id === item.id),
              ),
            ]
          : page.items,
      );
      if (!paged.current) setNextCursor(page.next_cursor);
      setLoaded(true);
      const id = contextId ?? selectedId ?? page.items[0]?.id;
      if (id) {
        const [detail, history] = await Promise.all([
          api<Experiment>(`/api/experiments/${id}`, { signal }),
          api<{ items: Activity[] }>(
            `/api/activity?experiment_id=${id}&limit=30`,
            { signal },
          ),
        ]);
        setSelected(detail);
        setActivity(history.items);
      }
    },
    [selectedId, contextId, runFilter],
  );
  useEffect(() => {
    const saved = sessionStorage.getItem("twin.pending-experiment");
    if (saved) {
      try {
        setPending(JSON.parse(saved));
      } catch {
        sessionStorage.removeItem("twin.pending-experiment");
      }
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        await refresh(controller.signal);
        setPollError(null);
      } catch (e) {
        if (!controller.signal.aborted)
          setPollError(e instanceof Error ? e.message : "Sin conexión");
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 3000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [refresh]);
  async function action(work: () => Promise<void>) {
    if (gate.current) return;
    gate.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error de operación");
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }
  async function start() {
    const request =
      pending ??
      (preview
        ? {
            key: crypto.randomUUID(),
            body: {
              preview_id: preview.id,
              profile,
              speed_multiplier: speed,
              accepted_exclusions_sha256:
                preview.manifest.artifacts["exclusions.jsonl"].sha256,
            },
          }
        : null);
    if (!request) return;
    sessionStorage.setItem("twin.pending-experiment", JSON.stringify(request));
    setPending(request);
    let operation: Operation;
    try {
      operation = await api<Operation>(
        "/api/experiments",
        mutation(request.body, request.key),
      );
    } catch (e) {
      if (
        e instanceof ApiFailure &&
        e.status < 500 &&
        e.status !== 401 &&
        e.status !== 403
      ) {
        sessionStorage.removeItem("twin.pending-experiment");
        setPending(null);
        setConfirmed(false);
      }
      throw e;
    }
    sessionStorage.removeItem("twin.pending-experiment");
    setPending(null);
    setConfirmed(false);
    window.history.replaceState(
      null,
      "",
      `/experimentos?id=${operation.experiment_id}`,
    );
    setSelected(
      await api<Experiment>(`/api/experiments/${operation.experiment_id}`),
    );
  }
  async function stop() {
    if (!selected) return;
    const storage = `twin.stop.${selected.id}`;
    const key = sessionStorage.getItem(storage) ?? crypto.randomUUID();
    sessionStorage.setItem(storage, key);
    await api<Operation>(
      `/api/experiments/${selected.id}/stop`,
      mutation({}, key),
    );
    await refresh();
  }
  const active = runs.some((r) => !terminal.has(r.state));
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">CARGA Y EJECUCIÓN</p>
          <h1>Experimentos</h1>
          <p>
            Prepara una carga, revisa sus exclusiones y sigue la ejecución real.
          </p>
        </div>
        <button
          className="button secondary"
          disabled={busy}
          onClick={() => void action(() => refresh())}
        >
          <ArrowClockwise size={17} aria-hidden />
          Actualizar
        </button>
      </div>
      {(error || pollError) && (
        <p role="alert" className="experiment-alert">
          {error || pollError}
        </p>
      )}
      <div className="experiment-grid">
        <section
          className="panel experiment-panel"
          aria-labelledby="prepare-title"
        >
          <h2 id="prepare-title">Preparar carga</h2>
          <p>
            Cargas revisadas de calibración y ajuste. El test final permanece
            reservado.
          </p>
          <div className="load-field">
            <label htmlFor="load-name">Carga</label>
            <select
              id="load-name"
              value={load}
              disabled={busy || !!pending}
              onChange={(e) => {
                setLoad(e.target.value);
                setPreview(null);
                setConfirmed(false);
              }}
            >
              {loads.map(([name, label]) => (
                <option key={name} value={name}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <button
            className="button secondary"
            disabled={busy || !!pending}
            onClick={() =>
              void action(async () => {
                setPreview(
                  await api<Preview>(
                    "/api/loads/preview",
                    mutation({ load_name: load }),
                  ),
                );
                setConfirmed(false);
              })
            }
          >
            Revisar carga
          </button>
          {preview && (
            <div className="experiment-review">
              <p>
                Conversation · {preview.manifest.load.partition} ·{" "}
                {preview.manifest.load.start}–{preview.manifest.load.end}.
              </p>
              <h3>Exclusiones de la carga</h3>
              <p>
                <strong>
                  {preview.manifest.population.eligible.requests} de{" "}
                  {preview.manifest.population.original.requests} peticiones
                  compatibles.
                </strong>{" "}
                Se excluyen {preview.manifest.population.excluded.requests} (
                {(preview.manifest.population.excluded_fraction * 100).toFixed(
                  2,
                )}{" "}
                %) porque entrada y salida superan el contexto de 2048 tokens.
                No se recortan ni se eliminan los huecos temporales.
              </p>
              <label>
                Perfil
                <select
                  value={profile}
                  disabled={!!pending}
                  onChange={(e) => setProfile(e.target.value)}
                >
                  <option value="serial">Serial · 1 secuencia</option>
                  <option value="concurrent">Concurrente · 4 secuencias</option>
                </select>
              </label>
              <label>
                Ritmo
                <select
                  value={speed}
                  disabled={!!pending}
                  onChange={(e) => setSpeed(Number(e.target.value))}
                >
                  {[
                    [1, "Base"],
                    [2, "Doble"],
                    [4, "Cuádruple"],
                  ].map(([value, label]) => (
                    <option key={value} value={value}>
                      {label} ·{" "}
                      {preview.manifest.duration_ns / 1e9 / Number(value)}{" "}
                      segundos
                    </option>
                  ))}
                </select>
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={!!pending}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                He revisado y acepto las{" "}
                {preview.manifest.population.excluded.requests} exclusiones de
                esta carga.
              </label>
            </div>
          )}
          {pending && (
            <p role="status">
              Hay una solicitud pendiente de confirmar. Reintentar conserva su
              clave y sus parámetros.
            </p>
          )}
          <button
            className="button primary"
            disabled={busy || (!pending && (!preview || !confirmed || active))}
            onClick={() => void action(start)}
          >
            {pending ? "Reintentar solicitud" : "Iniciar experimento"}
          </button>
          {active && (
            <p>
              Una ejecución mantiene reservado el motor hasta verificar su
              liberación.
            </p>
          )}
        </section>
        <section
          className="panel experiment-panel"
          aria-labelledby="follow-title"
        >
          <h2 id="follow-title">Seguimiento</h2>
          {!selected ? (
            <p>
              {loaded
                ? "Aún no hay experimentos registrados."
                : "Consultando experimentos…"}
            </p>
          ) : (
            <>
              <p className="badge neutral" role="status">
                {labels[selected.state] ?? selected.state}
              </p>
              <p>Fase: {labels[selected.phase] ?? selected.phase}</p>
              <p className="experiment-id">{selected.id}</p>
              <p>
                <strong>{selected.resolved}</strong> registros de petición
                guardados. Las no enviadas también se conservan.
              </p>
              {selected.reason && (
                <p>{outcome[selected.state] ?? selected.reason}</p>
              )}
              {selected.result && (
                <p>
                  {selected.result.valid_replay
                    ? "Replay verificado."
                    : "Resultado parcial o inválido: no utilizar para calibrar."}{" "}
                  Las ventanas y su suficiencia se evalúan por separado.
                </p>
              )}
              {!terminal.has(selected.state) && (
                <button
                  className="button secondary"
                  disabled={busy || selected.stop_requested}
                  onClick={() => void action(stop)}
                >
                  Detener envíos
                </button>
              )}
              <p>
                Detener impide nuevas admisiones; la operación sigue activa
                hasta resolver las enviadas y liberar el motor.
              </p>
              <h3>Actividad de esta ejecución</h3>
              <ol
                className="experiment-history"
                tabIndex={0}
                aria-label="Fases de la ejecución"
              >
                {activity.map((item) => (
                  <li key={item.seq}>
                    <time>
                      {new Date(item.created_at).toLocaleTimeString("es")}
                    </time>
                    <span>
                      {labels[item.detail] ??
                        labels[item.action] ??
                        item.action}
                    </span>
                    <small>Operador: {item.actor}</small>
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>
      </div>
      {selected && <Results id={selected.id} requests />}
      <section className="panel experiment-panel">
        <h2>Ejecuciones guardadas</h2>
        <form
          className="observation-filters"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const params = new URLSearchParams();
            for (const key of ["state", "profile", "since", "until"]) {
              const value = String(form.get(key) ?? "");
              if (value)
                params.set(
                  key,
                  key === "since" || key === "until"
                    ? new Date(value).toISOString()
                    : value,
                );
            }
            paged.current = false;
            setNextCursor(null);
            setRuns([]);
            setRunFilter(params.toString());
          }}
        >
          <label>
            Estado de ejecución
            <select name="state">
              <option value="">Todos</option>
              {[
                "accepted",
                "running",
                "stopping",
                "draining",
                "completed",
                "cancelled",
                "failed",
                "interrupted",
                "awaiting_reconciliation",
              ].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            Perfil de ejecución
            <select name="profile">
              <option value="">Todos</option>
              <option>serial</option>
              <option>concurrent</option>
            </select>
          </label>
          <label>
            Inicio desde
            <input name="since" type="datetime-local" />
          </label>
          <label>
            Inicio hasta
            <input name="until" type="datetime-local" />
          </label>
          <button className="button secondary">Filtrar ejecuciones</button>
        </form>
        <ul className="experiment-list">
          {runs.map((run) => (
            <li key={run.id}>
              <button
                className="experiment-run"
                aria-pressed={selected?.id === run.id}
                onClick={() => {
                  setSelected(run);
                  window.history.replaceState(
                    null,
                    "",
                    contextLink("/experimentos", run.id),
                  );
                }}
              >
                <span>{new Date(run.created_at).toLocaleString("es")}</span>
                <strong>{labels[run.state] ?? run.state}</strong>
                <small>{run.id}</small>
              </button>
            </li>
          ))}
        </ul>
        {nextCursor && (
          <button
            className="button secondary"
            disabled={busy}
            onClick={() =>
              void action(async () => {
                const page = await api<{
                  items: Experiment[];
                  next_cursor: string | null;
                }>(
                  `/api/experiments?limit=20&${runFilter}&cursor=${encodeURIComponent(nextCursor)}`,
                );
                paged.current = true;
                setRuns((old) => [
                  ...old,
                  ...page.items.filter(
                    (item) => !old.some((existing) => existing.id === item.id),
                  ),
                ]);
                setNextCursor(page.next_cursor);
              })
            }
          >
            Ver anteriores
          </button>
        )}
      </section>
    </>
  );
}
