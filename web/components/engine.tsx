"use client";
import type { ReactNode } from "react";
import { RotateCw } from "lucide-react";
import { useObservation } from "../lib/observation";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { MetricCard } from "./ui/metric-card";

type Live = ReturnType<typeof useObservation>;

export function RefreshButton({
  onClick,
  busy = false,
}: {
  onClick: () => void;
  busy?: boolean;
}) {
  return (
    <Button variant="secondary" size="sm" loading={busy} onClick={onClick}>
      <RotateCw size={15} strokeWidth={1.75} aria-hidden />
      Actualizar
    </Button>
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
          : (["neutral", "Motor no accesible"] as const);
  return (
    <section className="status-bar" aria-label="Conexión" aria-live="polite">
      <Badge tone={tone} dot>
        {state}
      </Badge>
      {engine?.connected && (
        <span>
          {`${engine.model_verified ? "Modelo verificado" : "Modelo sin verificar"} · perfil ${
            live.current
              ? (engine.effective_profile ?? "sin verificar")
              : "no confirmado"
          }`}
        </span>
      )}
      {elapsed !== null && <span className="muted">Hace {elapsed} s</span>}
      {action}
    </section>
  );
}

const signals: [string, string, string?][] = [
  ["running", "En ejecución"],
  ["waiting", "En cola"],
  ["kv_cache", "Caché KV", " %"],
];

export function EngineSignals({ live }: { live: Live }) {
  if (!live.data) return null;
  return (
    <div className="metrics" role="group" aria-label="Señales del motor">
      {signals.map(([key, name, suffix]) => {
        const signal = live.data!.signals[key];
        const value =
          signal?.value == null
            ? null
            : key === "kv_cache"
              ? Math.round(signal.value * 1000) / 10
              : signal.value;
        return (
          <MetricCard
            key={key}
            label={name}
            value={value}
            suffix={suffix}
            context={
              !live.current
                ? "Último valor conocido"
                : signal?.quality === "valid"
                  ? "Medido"
                  : "Sin dato verificado"
            }
          />
        );
      })}
    </div>
  );
}
