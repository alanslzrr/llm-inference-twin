"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { components } from "../lib/api.generated";
import {
  actions,
  explainDiagnostics,
  formatActivityDetail,
  label,
  loadLabel,
  partitionLabels,
  plural,
  profileShort,
  states,
  stepStatus,
  terminal,
  tone,
  type ExperimentDiagnostics,
} from "../lib/labels";
import {
  date,
  experimentLoadName,
  experimentPlannedRequests,
  number,
  useContextLink,
} from "../lib/observation";
import { RefreshButton } from "./engine";
import { Details, PageHeader, Panel } from "./page";
import { Results } from "./results";
import { Alert } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { DataTable } from "./ui/data-table";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "./ui/dialog";
import { EmptyState } from "./ui/empty-state";
import { Input } from "./ui/input";
import { PresenceSwap } from "./ui/presence";
import { Progress } from "./ui/progress";
import { SegmentedControl } from "./ui/segmented-control";
import { Select } from "./ui/select";
import { SkeletonDetails, SkeletonTable } from "./ui/skeleton";
import { Timeline } from "./ui/timeline";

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
type Pending = {
  key: string;
  body: {
    preview_id: string;
    profile: string;
    speed_multiplier: number;
    accepted_exclusions_sha256: string;
  };
};
const loads = [
  ["calibration-smoke", "Prueba breve · 500 s"],
  ["calibration-low", "Calibración · baja"],
  ["calibration-medium", "Calibración · media"],
  ["calibration-high", "Calibración · alta"],
  ["calibration-high-low", "Calibración · alta→baja"],
  ["tuning-low", "Ajuste · baja"],
  ["tuning-medium", "Ajuste · media"],
  ["tuning-high", "Ajuste · alta"],
  ["tuning-high-low", "Ajuste · alta→baja"],
  ["test-day2-medium", "Test · política en vivo · media"],
  ["test-day2-high-low", "Test · política en vivo · alta→baja"],
].map(([value, label]) => ({ value, label }));
const messages: Record<string, string> = {
  service_busy: "El motor está ocupado o pendiente de reconciliar.",
  idempotency_conflict: "Esta solicitud ya se envió con otros parámetros.",
  load_unavailable: "La carga no está disponible o ha cambiado.",
  backend_unavailable: "Sin conexión. Reintenta con la misma solicitud.",
  exclusions_not_accepted: "Acepta las exclusiones antes de iniciar.",
};
const outcomes: Record<string, string> = {
  completed: "Contadores verificados. Motor libre.",
  cancelled: "Envíos detenidos y pendientes resueltos. Motor libre.",
  failed: "No superó la verificación. Se conservan sus registros.",
  interrupted: "Interrumpida. Motor liberado; no se repite sola.",
  awaiting_reconciliation:
    "No se pudo verificar la liberación del motor. Nuevas ejecuciones bloqueadas.",
};
const ALL = "all";

class ApiFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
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

function formatPreviewInterval(
  partition: string,
  startIso: string,
  endIso: string,
  durationSeconds: number,
) {
  const part = partition ? (partitionLabels[partition] ?? partition) : "";
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    const fallbackRange =
      startIso || endIso ? [startIso, endIso].filter(Boolean).join("–") : "";
    return [part, fallbackRange].filter(Boolean).join(" · ") || "—";
  }
  const dayFmt = new Intl.DateTimeFormat("es", {
    dateStyle: "short",
    timeZone: "UTC",
  });
  const timeFmt = new Intl.DateTimeFormat("es", {
    timeStyle: "medium",
    timeZone: "UTC",
  });
  const sameDay = dayFmt.format(start) === dayFmt.format(end);
  const span = sameDay
    ? `${dayFmt.format(start)}, ${timeFmt.format(start)}–${timeFmt.format(end)} UTC`
    : `${dayFmt.format(start)} ${timeFmt.format(start)}–${dayFmt.format(end)} ${timeFmt.format(end)} UTC`;
  const durationPart = Number.isFinite(durationSeconds)
    ? ` (${number(durationSeconds, 0)} s)`
    : "";
  return [part, `${span}${durationPart}`].filter(Boolean).join(" · ");
}

export function Experiments() {
  const contextLink = useContextLink();
  const contextId = useSearchParams().get("id");
  const [runFilter, setRunFilter] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [load, setLoad] = useState("calibration-smoke");
  const [profile, setProfile] = useState("serial");
  const [speed, setSpeed] = useState("1");
  const [runs, setRuns] = useState<Experiment[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<Experiment | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [stopOpen, setStopOpen] = useState(false);
  const cancelStop = useRef<HTMLButtonElement>(null);
  const paged = useRef(false);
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
    if (!saved) return;
    try {
      setPending(JSON.parse(saved));
    } catch {
      sessionStorage.removeItem("twin.pending-experiment");
    }
  }, []);
  const active = runs.some((r) => !terminal.has(r.state));
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const cadence = active ? 1500 : 4000;
    async function poll() {
      try {
        await refresh(controller.signal);
        setPollError(null);
      } catch (e) {
        if (!controller.signal.aborted)
          setPollError(e instanceof Error ? e.message : "Sin conexión");
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, cadence);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [refresh, active]);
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
  function clearPending() {
    sessionStorage.removeItem("twin.pending-experiment");
    setPending(null);
    setConfirmed(false);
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
              speed_multiplier: Number(speed),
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
      // Only an unanswered request keeps its key for the retry.
      if (
        e instanceof ApiFailure &&
        e.status < 500 &&
        e.status !== 401 &&
        e.status !== 403
      )
        clearPending();
      throw e;
    }
    clearPending();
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
  async function more() {
    const page = await api<{
      items: Experiment[];
      next_cursor: string | null;
    }>(
      `/api/experiments?limit=20&${runFilter}&cursor=${encodeURIComponent(nextCursor!)}`,
    );
    paged.current = true;
    setRuns((old) => [
      ...old,
      ...page.items.filter((item) => !old.some((x) => x.id === item.id)),
    ]);
    setNextCursor(page.next_cursor);
  }
  const population = preview?.manifest.population;
  const seconds =
    preview && Number.isFinite(preview.manifest.duration_ns)
      ? preview.manifest.duration_ns / 1e9
      : 0;
  const selectedLoad = experimentLoadName(selected);
  const selectedPlanned = experimentPlannedRequests(selected);
  const selectedResult = selected?.result as
    { completed?: number; states?: Record<string, number> } | null | undefined;
  const completedCount = selectedResult
    ? (selectedResult.states?.completed ?? selectedResult.completed ?? 0)
    : null;
  const notSentCount = selectedResult?.states?.not_sent ?? 0;
  const progressValue =
    selected && terminal.has(selected.state) && completedCount !== null
      ? completedCount
      : (selected?.resolved ?? 0);
  const progressTone =
    selected?.state === "failed" ||
    selected?.state === "awaiting_reconciliation"
      ? ("danger" as const)
      : selected?.state === "cancelled" || selected?.state === "interrupted"
        ? ("warning" as const)
        : ("default" as const);
  const diagnosticMessage = selected
    ? explainDiagnostics(
        selected.diagnostics as ExperimentDiagnostics | null | undefined,
        selected.state,
      )
    : null;
  return (
    <>
      <PageHeader
        title="Experimentos"
        actions={
          <div className="page-actions">
            <span className="live-status" aria-live="polite">
              <span
                className="live-dot"
                data-state={pollError ? "danger" : active ? "live" : "idle"}
                aria-hidden
              />
              {pollError
                ? "Sin conexión"
                : active
                  ? "En vivo · cada 1,5 s"
                  : "Sincronización automática"}
            </span>
            {pollError && (
              <RefreshButton
                busy={busy}
                label="Reintentar"
                onClick={() => void action(() => refresh())}
              />
            )}
          </div>
        }
      />
      <Alert
        tone="danger"
        title="Operación no completada"
        open={!!(error || pollError)}
      >
        {error || pollError}
      </Alert>
      <div className="columns">
        <Panel title="Nuevo experimento">
          <div className="stack">
            <Select
              label="Carga"
              value={load}
              options={loads}
              disabled={busy || !!pending}
              onValueChange={(value) => {
                setLoad(value);
                setPreview(null);
                setConfirmed(false);
              }}
            />
            <Button
              variant="secondary"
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
            </Button>
          </div>
          <PresenceSwap
            viewKey={preview && population ? "preview" : "hint"}
            direction={preview && population ? 1 : -1}
            axis="y"
          >
            {preview && population ? (
              <div className="stack">
                <Details
                  items={[
                    [
                      "Intervalo",
                      formatPreviewInterval(
                        preview.manifest.load.partition,
                        preview.manifest.load.start,
                        preview.manifest.load.end,
                        seconds,
                      ),
                    ],
                    [
                      "Peticiones",
                      `${number(population.eligible.requests, 0)} de ${number(population.original.requests, 0)} ${plural(population.eligible.requests, "compatible", "compatibles")}`,
                    ],
                    [
                      "Excluidas",
                      `${number(population.excluded.requests, 0)} (${number(population.excluded_fraction * 100, 2)} %) · ${
                        population.excluded.requests === 0
                          ? "sin exclusiones"
                          : `${plural(population.excluded.requests, "supera", "superan")} 2048 tokens`
                      }`,
                    ],
                  ]}
                />
                <div className="field">
                  <span className="field-label">Perfil</span>
                  <SegmentedControl
                    label="Perfil"
                    value={profile}
                    disabled={!!pending}
                    onValueChange={setProfile}
                    options={[
                      { value: "serial", label: "Serial · 1" },
                      { value: "concurrent", label: "Concurrente · 4" },
                    ]}
                  />
                </div>
                <div className="field">
                  <span className="field-label">Ritmo</span>
                  <SegmentedControl
                    label="Ritmo"
                    value={speed}
                    disabled={!!pending}
                    onValueChange={setSpeed}
                    options={[1, 2, 4].map((x) => ({
                      value: String(x),
                      label: `×${x} · ${number(seconds / x, 1)} s`,
                    }))}
                  />
                </div>
                <Checkbox
                  label={`Acepto excluir ${number(population.excluded.requests, 0)} ${plural(population.excluded.requests, "petición", "peticiones")}.`}
                  checked={confirmed}
                  disabled={!!pending}
                  onCheckedChange={(value) => setConfirmed(value === true)}
                />
              </div>
            ) : (
              <ol className="steps-hint">
                <li>
                  Revisa la carga seleccionada para inspeccionar peticiones
                  compatibles y exclusiones.
                </li>
                <li>
                  Elige el perfil del motor (<code>Serial</code> o{" "}
                  <code>Concurrente</code>) y el ritmo de reproducción.
                </li>
                <li>
                  Confirma las exclusiones para habilitar el inicio del
                  experimento.
                </li>
              </ol>
            )}
          </PresenceSwap>
          {pending && (
            <p role="status" className="muted">
              La solicitud anterior no recibió respuesta. Reintentar usa la
              misma clave.
            </p>
          )}
          {active && !pending && (
            <p className="muted">El motor está ocupado por otra ejecución.</p>
          )}
          <Button
            loading={busy}
            disabled={!pending && (!preview || !confirmed || active)}
            onClick={() => void action(start)}
          >
            {pending ? "Reintentar solicitud" : "Iniciar experimento"}
          </Button>
        </Panel>
        <Panel
          title="Ejecución"
          meta={
            selected && (
              <Badge tone={tone(selected.state)} role="status">
                {label(states, selected.state)}
              </Badge>
            )
          }
        >
          {!selected ? (
            !loaded && !pollError ? (
              <div
                className="stack"
                role="status"
                aria-label="Cargando ejecución"
                aria-busy="true"
              >
                <SkeletonDetails rows={5} />
                <SkeletonTable rows={3} columns={2} minHeight={160} />
              </div>
            ) : (
              <p className="muted">Aún no hay experimentos.</p>
            )
          ) : (
            <>
              <Details
                items={[
                  ["Carga", loadLabel(selectedLoad)],
                  [
                    "Perfil y ritmo",
                    [
                      selected.input?.profile
                        ? (profileShort[String(selected.input.profile)] ??
                          String(selected.input.profile))
                        : null,
                      typeof selected.input?.speed_multiplier === "number" &&
                      Number.isFinite(selected.input.speed_multiplier)
                        ? `×${number(selected.input.speed_multiplier, 2)}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "—",
                  ],
                  ["Fase", label(states, selected.phase)],
                  [
                    terminal.has(selected.state) && completedCount !== null
                      ? "Peticiones completadas"
                      : "Peticiones procesadas",
                    selectedPlanned
                      ? `${number(progressValue, 0)} de ${number(selectedPlanned, 0)}${
                          terminal.has(selected.state) && notSentCount > 0
                            ? ` (${number(notSentCount, 0)} ${plural(notSentCount, "no enviada", "no enviadas")})`
                            : ""
                        }`
                      : number(progressValue, 0),
                  ],
                  ...(selected.result
                    ? ([
                        [
                          "Replay",
                          selected.result.valid_replay
                            ? "Verificado"
                            : "Parcial o inválido",
                        ],
                      ] as [string, string][])
                    : []),
                  [
                    "Referencia",
                    <code key="id" title={selected.id}>
                      {selected.id.slice(0, 8)}
                    </code>,
                  ],
                ]}
              />
              {selectedPlanned && selectedPlanned > 0 && (
                <Progress
                  value={progressValue}
                  max={selectedPlanned}
                  tone={progressTone}
                  label={
                    terminal.has(selected.state)
                      ? "Peticiones completadas"
                      : "Avance del experimento"
                  }
                  showValue
                />
              )}
              <Alert
                tone={selected.state === "failed" ? "danger" : "warning"}
                title="Motivo de detención"
                open={!!diagnosticMessage}
              >
                {diagnosticMessage}
              </Alert>
              {!diagnosticMessage && selected.reason && (
                <p>{outcomes[selected.state] ?? selected.reason}</p>
              )}
              {!terminal.has(selected.state) && (
                <Dialog
                  open={stopOpen}
                  onOpenChange={(next) => !busy && setStopOpen(next)}
                >
                  <DialogTrigger asChild>
                    <Button
                      variant="danger"
                      disabled={busy || selected.stop_requested}
                    >
                      Detener envíos
                    </Button>
                  </DialogTrigger>
                  <DialogContent
                    role="alertdialog"
                    title="¿Detener los envíos?"
                    onOpenAutoFocus={(event) => {
                      event.preventDefault();
                      cancelStop.current?.focus();
                    }}
                  >
                    <p className="muted">
                      Se cierran nuevas llegadas. Las peticiones enviadas
                      terminarán y se conservarán los resultados parciales.
                    </p>
                    <div className="dialog-actions">
                      <DialogClose asChild>
                        <Button
                          ref={cancelStop}
                          variant="secondary"
                          disabled={busy}
                        >
                          Cancelar
                        </Button>
                      </DialogClose>
                      <Button
                        variant="danger"
                        loading={busy}
                        onClick={() =>
                          void action(async () => {
                            await stop();
                            setStopOpen(false);
                          })
                        }
                      >
                        Confirmar parada
                      </Button>
                    </div>
                    {error && (
                      <p
                        role="alert"
                        className="form-error"
                        style={{ marginTop: "var(--space-3)" }}
                      >
                        {error}
                      </p>
                    )}
                  </DialogContent>
                </Dialog>
              )}
              <Timeline
                label="Fases de la ejecución"
                now={Date.now()}
                maxHeight={220}
                events={activity.map((item) => {
                  const newest = activity.every(
                    (other) => other.seq <= item.seq,
                  );
                  const detailText = formatActivityDetail(
                    item.action,
                    item.detail,
                  );
                  return {
                    id: String(item.seq),
                    at: item.created_at,
                    status: stepStatus(
                      item.action === "phase" && item.detail
                        ? item.detail
                        : item.action,
                      newest,
                      !terminal.has(selected.state),
                    ),
                    title:
                      item.action === "phase"
                        ? item.detail
                          ? label(states, item.detail)
                          : label(actions, item.action)
                        : item.action === "accepted" &&
                            item.detail === "experiment"
                          ? label(actions, item.action)
                          : `${label(actions, item.action)}${
                              detailText && detailText !== "—"
                                ? ` · ${detailText}`
                                : ""
                            }`,
                  };
                })}
              />
            </>
          )}
        </Panel>
      </div>
      {(selected?.id ?? contextId) && (
        <Results
          id={(selected?.id ?? contextId)!}
          requests
          showDiagnostic={false}
        />
      )}
      <Panel title="Historial">
        <form
          className="filters"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const params = new URLSearchParams();
            for (const key of ["state", "profile", "since", "until"]) {
              const value = String(form.get(key) ?? "");
              if (!value || value === ALL) continue;
              if (key === "since" || key === "until") {
                const parsed = new Date(value);
                if (!Number.isNaN(parsed.getTime()))
                  params.set(key, parsed.toISOString());
              } else {
                params.set(key, value);
              }
            }
            paged.current = false;
            setNextCursor(null);
            setRuns([]);
            setRunFilter(params.toString());
          }}
        >
          <Select
            label="Estado"
            name="state"
            defaultValue={ALL}
            options={[
              { value: ALL, label: "Todos" },
              ...[
                "accepted",
                "running",
                "stopping",
                "draining",
                "completed",
                "cancelled",
                "failed",
                "interrupted",
                "awaiting_reconciliation",
              ].map((s) => ({ value: s, label: label(states, s) })),
            ]}
          />
          <Select
            label="Perfil"
            name="profile"
            defaultValue={ALL}
            options={[
              { value: ALL, label: "Todos" },
              { value: "serial", label: profileShort.serial },
              { value: "concurrent", label: profileShort.concurrent },
            ]}
          />
          <Input
            label="Desde"
            name="since"
            type="datetime-local"
            enterKeyHint="next"
          />
          <Input
            label="Hasta"
            name="until"
            type="datetime-local"
            enterKeyHint="search"
          />
          <Button variant="secondary" type="submit">
            Filtrar
          </Button>
        </form>
        <PresenceSwap
          viewKey={
            !loaded && !pollError
              ? "loading"
              : loaded && !runs.length
                ? "empty"
                : "table"
          }
          axis="none"
        >
          {!loaded && !pollError ? (
            <SkeletonTable
              label="Cargando historial"
              rows={5}
              columns={5}
              minHeight={260}
            />
          ) : loaded && !runs.length ? (
            <EmptyState
              animate={false}
              title="Sin ejecuciones"
              description="Ninguna ejecución coincide con el filtro."
            />
          ) : (
            <DataTable
              label="Ejecuciones guardadas"
              rowKey="id"
              rows={runs}
              columns={[
                {
                  key: "created_at",
                  label: "Inicio",
                  render: (_, run) => (
                    <button
                      type="button"
                      className="row-link"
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
                      {date(run.created_at)}
                    </button>
                  ),
                },
                {
                  key: "manifest",
                  label: "Carga",
                  sortable: false,
                  render: (_, run) => loadLabel(experimentLoadName(run)),
                },
                {
                  key: "state",
                  label: "Estado",
                  render: (v) => label(states, String(v)),
                },
                {
                  key: "input",
                  label: "Perfil",
                  sortable: false,
                  render: (_, run) =>
                    profileShort[String(run.input.profile)] ??
                    String(run.input.profile),
                },
                {
                  key: "id",
                  label: "Referencia",
                  sortable: false,
                  render: (v) =>
                    v ? (
                      <code title={String(v)}>{String(v).slice(0, 8)}</code>
                    ) : (
                      "—"
                    ),
                },
              ]}
            />
          )}
        </PresenceSwap>
        {nextCursor && (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => void action(more)}
          >
            Ver anteriores
          </Button>
        )}
      </Panel>
    </>
  );
}
