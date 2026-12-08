"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import type { components } from "../lib/api.generated";
import {
  label,
  loadLabel,
  profileShort,
  requestStates,
  states,
  terminal,
} from "../lib/labels";
import {
  buildRun,
  frameAt,
  inFlightSeries,
  isFailure,
  useLifecycle,
} from "../lib/lifecycle";
import {
  date,
  experimentLoadName,
  number,
  useContextLink,
  useObservation,
  useRead,
  type Experiment,
  type Page,
} from "../lib/observation";
import { LiveSyncStatus } from "./engine";
import { FlowScene, arrivals, type FlowSignals } from "./flow-scene";
import { PageHeader, Panel } from "./page";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { EmptyState } from "./ui/empty-state";
import { SegmentedControl } from "./ui/segmented-control";
import { Select } from "./ui/select";
import { Skeleton } from "./ui/skeleton";
import { Sparkline } from "./ui/sparkline";
import { useLiveReducedMotion } from "./ui/use-live-reduced-motion";
import styles from "./flow.module.css";

type Forecast = components["schemas"]["Forecast"];

/** The live view trails the log a little so every transition it draws has arrived. */
const DELAY_MS = 1500;

const stageNames: [string, string][] = [
  ["preparing", "Preparando"],
  ["starting", "Arrancando"],
  ["warming", "Calentando"],
  ["replaying", "Reproduciendo"],
  ["draining", "Drenando"],
  ["done", "Terminado"],
];
const captions: Record<string, string> = {
  accepted: "Ensayo aceptado. El motor arranca en cuanto quede libre.",
  preparing: "Comprobando la carga y la configuración.",
  starting: "Arrancando el motor con el perfil elegido.",
  warming: "Calentando el motor con peticiones que no se miden.",
  replaying:
    "Las peticiones llegan al ritmo de la traza y el motor las atiende.",
  changing_profile: "Admisiones paradas mientras el motor cambia de perfil.",
  draining: "Sin más llegadas. El motor termina lo que tiene en curso.",
  done: "Ensayo terminado. Se reproduce con los tiempos registrados.",
};
const sources: Record<string, string> = {
  live: "En vivo",
  recorded: "Grabado",
  reconstructed: "Reconstruido",
};

const clockText = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

/** Generated tokens per second, from the engine's counter between two observations. */
function useTokenRate(
  value: number | null | undefined,
  observedAt: string | undefined,
) {
  const previous = useRef<{ value: number; at: number } | null>(null);
  const [rate, setRate] = useState<number | null>(null);
  useEffect(() => {
    if (typeof value !== "number" || !observedAt) return;
    const at = Date.parse(observedAt);
    const last = previous.current;
    previous.current = { value, at };
    if (last && at > last.at && value >= last.value)
      setRate((value - last.value) / ((at - last.at) / 1000));
  }, [value, observedAt]);
  return rate;
}

export function Flow() {
  const search = useSearchParams();
  const link = useContextLink();
  const live = useObservation();
  const runs = useRead<Page<Experiment>>("/api/experiments?limit=20", 10000);
  const id =
    search.get("id") ??
    live.data?.active_experiment_id ??
    runs.data?.items[0]?.id ??
    null;
  const lifecycle = useLifecycle(id);
  const run = useMemo(() => buildRun(lifecycle.entries), [lifecycle.entries]);
  const source = lifecycle.meta?.source ?? null;
  const isLive = source === "live";
  const experiment = useRead<Experiment>(
    id ? `/api/experiments/${id}` : null,
    isLive ? 1500 : 0,
  );
  const forecasts = useRead<Forecast[]>(
    id ? `/api/experiments/${id}/forecasts` : null,
    isLive ? 5000 : 0,
  );
  const reduced = useLiveReducedMotion();
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState("10");
  const [t, setT] = useState(0);
  const time = useRef(0);
  const end = Math.max(run.horizon, run.duration ?? 0);

  useEffect(() => {
    time.current = 0;
    setT(0);
    setPlaying(true);
  }, [id]);

  // One clock per view: live follows the worker's clock, a replay advances at the chosen speed.
  const { clock } = lifecycle;
  useEffect(() => {
    let frame = 0;
    let last = 0;
    let painted = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const dt = last ? Math.min(100, now - last) : 0;
      last = now;
      if (isLive) {
        const at = clock();
        if (at !== null) time.current = Math.max(0, at - DELAY_MS);
      } else if (playing && end > 0) {
        time.current = Math.min(end, time.current + dt * Number(speed));
        if (time.current >= end) setPlaying(false);
      }
      if (now - painted < (reduced ? 1000 : 33)) return;
      painted = now;
      setT(time.current);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [isLive, playing, speed, reduced, end, clock]);

  const frame = useMemo(() => frameAt(run, t), [run, t]);
  const series = useMemo(() => inFlightSeries(run, t), [run, t]);
  const signal = (key: string, scale = 1) => {
    const s = live.data?.signals[key];
    return s?.quality === "valid" && typeof s.value === "number"
      ? s.value * scale
      : null;
  };
  const measured =
    isLive &&
    live.current &&
    !!live.data?.engine.connected &&
    live.data.active_experiment_id === id;
  const tokenRate = useTokenRate(
    measured ? signal("generation_tokens") : null,
    live.data?.observed_at,
  );
  const signals: FlowSignals = measured
    ? {
        running: signal("running"),
        waiting: signal("waiting"),
        kvCache: signal("kv_cache", 100),
        measured: true,
      }
    : { running: null, waiting: null, kvCache: null, measured: false };

  const job = experiment.data;
  const finished = !!job && terminal.has(job.state);
  const phase = isLive
    ? frame.paused
      ? "changing_profile"
      : (job?.phase ?? job?.state ?? "accepted")
    : frame.paused
      ? "changing_profile"
      : t >= end
        ? "done"
        : "replaying";
  const current = isLive
    ? phase === "changing_profile"
      ? "replaying"
      : phase
    : t >= end
      ? "done"
      : "replaying";
  const currentIndex = stageNames.findIndex(([key]) => key === current);
  const progress =
    current === "replaying" && run.duration ? Math.min(1, t / run.duration) : 1;
  const forecast = useMemo(() => {
    const start = lifecycle.meta?.start_at
      ? Date.parse(lifecycle.meta.start_at)
      : NaN;
    if (!forecasts.data?.length || !Number.isFinite(start)) return null;
    return (
      forecasts.data.findLast((f) => Date.parse(f.created_at) <= start + t) ??
      null
    );
  }, [forecasts.data, lifecycle.meta?.start_at, t]);
  const forecastValues = forecast
    ? (
        forecast.profiles as Record<
          string,
          { values: { p95_ttft_ms: number } | null }
        >
      )[forecast.current_profile]?.values
    : null;
  const advice = forecast?.recommendation as
    { decision: string; profile: string | null } | undefined;

  const options = (runs.data?.items ?? []).map((r) => ({
    value: r.id,
    label: [
      loadLabel(experimentLoadName(r)),
      r.input?.profile
        ? (profileShort[String(r.input.profile)] ?? String(r.input.profile))
        : null,
      r.state ? label(states, r.state) : null,
      date(r.created_at),
    ]
      .filter((part): part is string => !!part && part !== "—")
      .join(" · "),
  }));
  if (id && !options.some((o) => o.value === id))
    options.unshift({ value: id, label: `Ejecución ${id.slice(0, 8)}` });

  const timeline = (
    <>
      <ol className={styles.stagesList} aria-label="Fases del ensayo">
        {stageNames.map(([key, name], index) => (
          <li
            key={key}
            className={styles.stage}
            aria-current={index === currentIndex ? "step" : undefined}
            data-done={index < currentIndex || undefined}
            style={
              index === currentIndex
                ? ({ "--stage-progress": progress } as CSSProperties)
                : undefined
            }
          >
            {key === "done" && finished && job
              ? label(states, job.state)
              : name}
          </li>
        ))}
      </ol>
      {!isLive && lifecycle.meta && end > 0 && (
        <div className={styles.controls}>
          <Button
            variant="secondary"
            size="sm"
            className="icon-button"
            aria-label={
              playing ? "Pausar" : t >= end ? "Repetir" : "Reproducir"
            }
            onClick={() => {
              if (t >= end) {
                time.current = 0;
                setT(0);
              }
              setPlaying(!playing || t >= end);
            }}
          >
            {playing ? (
              <Pause size={16} strokeWidth={1.75} aria-hidden />
            ) : t >= end ? (
              <RotateCcw size={16} strokeWidth={1.75} aria-hidden />
            ) : (
              <Play size={16} strokeWidth={1.75} aria-hidden />
            )}
          </Button>
          <input
            type="range"
            className={styles.scrub}
            aria-label="Momento del ensayo"
            min={0}
            max={Math.ceil(end)}
            step={100}
            value={Math.min(end, t)}
            aria-valuetext={`${clockText(t)} de ${clockText(end)}`}
            onChange={(event) => {
              time.current = Number(event.target.value);
              setT(time.current);
            }}
          />
          <span className={styles.clock}>
            {clockText(t)} / {clockText(end)}
          </span>
          <SegmentedControl
            label="Velocidad"
            value={speed}
            onValueChange={setSpeed}
            options={[
              { value: "1", label: "1×" },
              { value: "10", label: "10×" },
              { value: "60", label: "60×" },
            ]}
          />
        </div>
      )}
      <p className={styles.footnote}>
        {isLive
          ? `En vivo con ${number(DELAY_MS / 1000, 1)} s de retraso. `
          : ""}
        La secuencia de cada petición y su espera se estiman con sus tiempos de
        envío, primer token y cierre.
      </p>
    </>
  );

  const header = (
    <PageHeader
      title="Flujo"
      description="Las peticiones de cada ensayo atravesando el servicio."
      actions={
        <LiveSyncStatus
          live={live}
          onRetry={() => {
            live.refresh();
            runs.refresh();
          }}
        />
      }
    />
  );
  if (runs.data && !runs.data.items.length && !id)
    return (
      <>
        {header}
        <Panel title="Flujo de inferencia">
          <EmptyState
            title="Sin ensayos"
            description="Lanza un ensayo para ver sus peticiones aquí."
            action={
              <Link href={link("/experimentos")} className="back-link">
                Ir a Experimentos
              </Link>
            }
          />
        </Panel>
      </>
    );

  return (
    <>
      {header}
      {id && (
        <div className="toolbar">
          <Select
            label="Experimento"
            value={id}
            options={options}
            onValueChange={(value) =>
              window.history.replaceState(null, "", link("/flujo", value))
            }
          />
        </div>
      )}
      <Panel
        title="Flujo de inferencia"
        label="Flujo de inferencia"
        meta={
          source && (
            <Badge tone={isLive ? "success" : "neutral"} dot={isLive}>
              {sources[source] ?? source}
            </Badge>
          )
        }
      >
        {lifecycle.error && (
          <p role="alert" className="form-error">
            No se pudo leer el registro de peticiones.
          </p>
        )}
        {!lifecycle.meta && !lifecycle.error ? (
          <Skeleton label="Cargando el flujo" lines={4} minHeight={360} />
        ) : (
          <div className={styles.body}>
            <div className={styles.main}>
              <FlowScene
                frame={frame}
                signals={signals}
                stage={current}
                reduced={reduced}
              />
              {timeline}
            </div>
            <aside className={styles.side} aria-label="Lecturas del flujo">
              <p className={styles.caption} aria-live="polite">
                {captions[phase] ?? label(states, phase)}
              </p>
              <dl className={styles.stats}>
                <div>
                  <dt>En ejecución</dt>
                  <dd>
                    {number(signals.running ?? frame.running, 0)}
                    <small>de {frame.slots}</small>
                  </dd>
                </div>
                <div>
                  <dt>En cola</dt>
                  <dd>
                    {number(signals.waiting ?? frame.queued.length, 0)}
                    <small>{arrivals(frame.arrivalRate)}</small>
                  </dd>
                </div>
                <div>
                  <dt>TTFT · 30 s</dt>
                  <dd>
                    {frame.ttftP95 === null
                      ? "—"
                      : `${number(frame.ttftP95 / 1000, 1)} s`}
                    <small>P95</small>
                  </dd>
                </div>
                <div>
                  <dt>Tokens/s</dt>
                  <dd>
                    {number(
                      measured ? tokenRate : frame.outputTokensPerSecond,
                      0,
                    )}
                    <small>{measured ? "motor" : "estimado"}</small>
                  </dd>
                </div>
              </dl>
              <Sparkline
                data={series}
                label="Peticiones en curso · 60 s"
                value={number(series.at(-1) ?? 0, 0)}
                domain={[0, Math.max(4, ...series)]}
                area
              />
              {forecast && (
                <section className={styles.section}>
                  <h3>Previsión del gemelo · próxima ventana</h3>
                  <p className={styles.caption}>
                    {forecastValues
                      ? `P95 de TTFT ${number(forecastValues.p95_ttft_ms / 1000, 1)} s con ${profileShort[forecast.current_profile] ?? forecast.current_profile}.`
                      : "Sin valor evaluable para el perfil actual."}{" "}
                    {advice?.decision === "change" && advice.profile
                      ? `Recomienda ${profileShort[advice.profile] ?? advice.profile}.`
                      : advice?.decision === "keep"
                        ? "Recomienda mantenerlo."
                        : ""}
                  </p>
                </section>
              )}
              <section className={styles.section}>
                <h3>Últimas respuestas</h3>
                {frame.recent.length ? (
                  <ul className={styles.answers}>
                    {frame.recent.map((r) => (
                      <li
                        key={r.row}
                        data-failed={isFailure(r.state) || undefined}
                      >
                        <i aria-hidden />
                        <span>
                          #{r.index} ·{" "}
                          {isFailure(r.state)
                            ? label(requestStates, r.state ?? "")
                            : `${number(r.output, 0)} tokens`}
                        </span>
                        <span>
                          {r.ttft === null
                            ? "—"
                            : `${number(r.ttft / 1000, 2)} s`}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.caption}>Todavía ninguna.</p>
                )}
              </section>
            </aside>
          </div>
        )}
      </Panel>
    </>
  );
}
