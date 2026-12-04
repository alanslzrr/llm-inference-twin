"use client";
import type { ReactNode } from "react";
import { RotateCw } from "lucide-react";
import { number, useObservation, useSignalHistory } from "../lib/observation";
import { plural, profileShort } from "../lib/labels";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Gauge } from "./ui/gauge";
import { LineChart } from "./ui/line-chart";
import { MetricCard } from "./ui/metric-card";
import { SkeletonCard } from "./ui/skeleton";
import { Sparkline } from "./ui/sparkline";

type Live = ReturnType<typeof useObservation>;

export function RefreshButton({
  onClick,
  busy = false,
  label = "Actualizar",
}: {
  onClick: () => void;
  busy?: boolean;
  label?: string;
}) {
  return (
    <Button variant="secondary" size="sm" loading={busy} onClick={onClick}>
      <RotateCw size={15} strokeWidth={1.75} aria-hidden />
      {label}
    </Button>
  );
}

/** Shows automatic live synchronization; offers manual retry only on failure or staleness. */
export function LiveSyncStatus({
  live,
  onRetry,
}: {
  live: Live;
  onRetry?: () => void;
}) {
  const state = live.error
    ? "danger"
    : live.stale
      ? "warning"
      : live.active
        ? "live"
        : "idle";
  const text = live.error
    ? "Sin conexión"
    : live.stale
      ? `Sin actualizar (${number(live.elapsed ?? 0, 0)} s)`
      : live.active
        ? "En vivo · cada 1,5 s"
        : "Sincronización automática";
  return (
    <div className="page-actions">
      <span className="live-status" aria-live="polite">
        <span className="live-dot" data-state={state} aria-hidden />
        {text}
      </span>
      {(live.error || live.stale) && (
        <RefreshButton onClick={onRetry ?? live.refresh} label="Reintentar" />
      )}
    </div>
  );
}

/** Connection, model identity and effective profile in one line. */
export function EngineStatus({
  live,
  action,
}: {
  live: Live;
  action?: ReactNode;
}) {
  const { data, error, stale, elapsed } = live;
  const engine = data?.engine;
  const [tone, state] = error
    ? (["danger", "Sin conexión"] as const)
    : stale
      ? (["warning", "Desactualizado"] as const)
      : !engine
        ? (["neutral", "Comprobando"] as const)
        : engine.connected
          ? (["success", "Motor activo"] as const)
          : (["neutral", "Motor en reposo"] as const);
  const profileLabel =
    live.current && engine?.effective_profile
      ? (profileShort[engine.effective_profile] ?? engine.effective_profile)
      : live.current
        ? "sin verificar"
        : "no confirmado";
  return (
    <section className="status-bar" aria-label="Conexión" aria-live="polite">
      <Badge tone={tone} dot>
        {state}
      </Badge>
      {engine?.connected && (
        <span>
          {`${engine.model_verified ? "Modelo verificado" : "Modelo sin verificar"} · perfil ${profileLabel}`}
        </span>
      )}
      {elapsed !== null && (
        <span className="muted tabular-nums status-elapsed">
          Hace {number(elapsed, 0)} s
        </span>
      )}
      {action}
    </section>
  );
}

const kvThresholds = [
  { from: 0, tone: "success" as const, label: "Normal" },
  { from: 60, tone: "warning" as const, label: "Alta" },
  { from: 85, tone: "danger" as const, label: "Crítica" },
];

export function EngineSignals({ live }: { live: Live }) {
  const history = useSignalHistory(live);
  if (!live.data) {
    if (live.error) return null;
    return (
      <div
        className="signal-layout"
        role="status"
        aria-label="Cargando señales del motor"
        aria-busy="true"
      >
        <div className="signal-cards">
          <SkeletonCard index={0} />
          <SkeletonCard index={1} />
        </div>
        <SkeletonCard index={2} />
      </div>
    );
  }
  const runningSignal = live.data.signals.running;
  const waitingSignal = live.data.signals.waiting;
  const kvSignal = live.data.signals.kv_cache;
  const runningValue =
    typeof runningSignal?.value === "number" &&
    Number.isFinite(runningSignal.value)
      ? runningSignal.value
      : null;
  const waitingValue =
    typeof waitingSignal?.value === "number" &&
    Number.isFinite(waitingSignal.value)
      ? waitingSignal.value
      : null;
  const kvPercent =
    typeof kvSignal?.value === "number" && Number.isFinite(kvSignal.value)
      ? Math.round(kvSignal.value * 1000) / 10
      : null;
  const runningPoints = history.filter(
    (s): s is (typeof history)[number] & { running: number } =>
      s.running !== null && Number.isFinite(s.running),
  );
  const waitingPoints = history.filter(
    (s): s is (typeof history)[number] & { waiting: number } =>
      s.waiting !== null && Number.isFinite(s.waiting),
  );
  const runningSeries = runningPoints.map((s) => s.running);
  const runningLabels = runningPoints.map((s) => s.label);
  const waitingSeries = waitingPoints.map((s) => s.waiting);
  const waitingLabels = waitingPoints.map((s) => s.label);
  const contextOf = (quality?: string) =>
    !live.current
      ? "Último valor conocido"
      : quality === "valid"
        ? "Medido en vivo"
        : "Motor detenido · sin dato";

  return (
    <div className="stack">
      <div
        className="signal-layout"
        role="group"
        aria-label="Señales del motor"
      >
        <div className="signal-cards">
          <div className="stack">
            <MetricCard
              label="En ejecución"
              value={runningValue}
              context={contextOf(runningSignal?.quality)}
            />
            {runningSeries.length >= 2 && (
              <Sparkline
                data={runningSeries}
                labels={runningLabels}
                label="Tendencia de peticiones en ejecución"
                value={`${number(runningValue ?? 0, 0)} ${plural(runningValue ?? 0, "activa", "activas")}`}
                tone="accent"
                area
                interactive
              />
            )}
          </div>
          <div className="stack">
            <MetricCard
              label="En cola"
              value={waitingValue}
              context={contextOf(waitingSignal?.quality)}
            />
            {waitingSeries.length >= 2 && (
              <Sparkline
                data={waitingSeries}
                labels={waitingLabels}
                label="Tendencia de peticiones en cola"
                value={`${number(waitingValue ?? 0, 0)} en espera`}
                tone={waitingValue && waitingValue > 0 ? "warning" : "success"}
                area
                interactive
              />
            )}
          </div>
        </div>
        {kvPercent !== null && live.current && kvSignal?.quality === "valid" ? (
          <div className="gauge-card">
            <Gauge
              value={kvPercent}
              min={0}
              max={100}
              label="Caché KV"
              detail={`${number(kvPercent, 1)} %`}
              thresholds={kvThresholds}
            />
          </div>
        ) : (
          <MetricCard
            label="Caché KV"
            value={kvPercent}
            suffix=" %"
            context={contextOf(kvSignal?.quality)}
          />
        )}
      </div>
      {history.length >= 3 && (
        <div className="chart-box">
          <h3>Actividad del motor en vivo</h3>
          <LineChart
            label="Evolución en vivo de concurrencia y cola del motor"
            height={180}
            categoryLabel="Hora"
            data={history.map((s) => ({
              key: s.at,
              label: s.label,
              axisLabel: s.label,
              values: {
                running: s.running ?? 0,
                waiting: s.waiting ?? 0,
                kv: s.kvCache ?? 0,
              },
            }))}
            series={[
              {
                key: "running",
                label: "En ejecución",
                color: "var(--series-1)",
                area: true,
              },
              {
                key: "waiting",
                label: "En cola",
                color: "var(--warning)",
                area: false,
              },
              {
                key: "kv",
                label: "Caché KV (%)",
                color: "var(--series-2)",
                dashed: true,
                area: false,
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}
