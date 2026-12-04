"use client";
import type { components } from "../lib/api.generated";
import { profileShort } from "../lib/labels";
import { number, seconds, useRead } from "../lib/observation";
import { Panel } from "./page";
import { ConfirmChange } from "./profile-change";
import { Badge } from "./ui/badge";
import { DataTable } from "./ui/data-table";
import { SkeletonTable } from "./ui/skeleton";
type Forecast = components["schemas"]["Forecast"];
type Prediction = {
  evaluable: boolean;
  reason: string | null;
  values: { p95_ttft_ms: number; completed_requests_per_second: number } | null;
};
const reasons: Record<string, string> = {
  insufficient_past_arrivals:
    "menos de 100 envíos observados en la ventana anterior",
  insufficient_completed_outputs: "menos de 30 salidas completadas",
  no_completed_outputs: "sin salidas completadas",
  outside_training_bounds: "carga fuera del dominio calibrado",
  profile_without_calibration: "perfil sin calibración",
  missing_or_invalid_features: "carga no válida",
};
const decisions: Record<string, string> = {
  keep: "Mantener",
  change: "Cambiar a",
  not_evaluable: "Sin recomendación",
};
const explain = (code: string | null) =>
  ({
    current_meets_slo: "El perfil actual cumple el objetivo.",
    improvement_exceeds_tolerance:
      "El perfil actual incumple el objetivo y el otro reduce el P95 más de un 15 %.",
    difference_within_tolerance:
      "La diferencia entre perfiles no supera el 15 % de error admitido.",
  })[code ?? ""] ?? "Algún perfil no es evaluable con lo observado.";

/** The twin's next-window forecast for the running replay; Servicio may act on it. */
export function NextWindow({
  experimentId,
  effective,
  profiles: profileSpecs,
  control = false,
  standalone = false,
  onAccepted,
}: {
  experimentId: string;
  effective: string | null;
  profiles?: Record<string, { max_num_seqs: number }>;
  control?: boolean;
  standalone?: boolean;
  onAccepted?: (id: string) => void;
}) {
  const { data, error } = useRead<Forecast[]>(
    `/api/experiments/${experimentId}/forecasts`,
  );
  const latest = data?.at(-1);
  const advice = latest?.recommendation as
    | {
        decision: string;
        profile: string | null;
        reasons: string[];
        limitations: string[];
      }
    | undefined;
  const predictions = (latest?.profiles ?? {}) as Record<string, Prediction>;
  const badge = <Badge tone="neutral">Previsión · no medida</Badge>;
  const body = (
    <>
      {error && (
        <p role="alert" className="form-error">
          No se pudo leer la previsión.
        </p>
      )}
      {!data && !error && (
        <SkeletonTable
          label="Cargando previsión"
          rows={2}
          columns={5}
          minHeight={156}
        />
      )}
      {data && !latest && (
        <p className="muted">
          El gemelo prevé cada ventana al cerrar la anterior; la primera
          previsión llega a los 600 s de reproducción.
        </p>
      )}
      {latest && advice && (
        <>
          <p className="muted tabular-nums">
            Del segundo {number(latest.horizon_start_s, 0)} al{" "}
            {number(latest.horizon_end_s, 0)}
            {latest.segment ? ` del tramo ${latest.segment + 1}` : ""} · solo
            con lo observado hasta su inicio · perfil actual{" "}
            {profileShort[latest.current_profile] ?? latest.current_profile}.
          </p>
          <DataTable
            label="Previsión por perfil"
            rowKey="profile"
            emptyMessage="Sin perfiles previstos."
            rows={Object.entries(predictions).map(([profile, p]) => {
              const reasonText = (p.reason ?? "")
                .split(",")
                .map((r) => r.trim())
                .filter(Boolean)
                .map((r) => reasons[r] ?? r)
                .join("; ");
              return {
                profile: profileShort[profile] ?? profile,
                p95: p.values ? seconds(p.values.p95_ttft_ms) : "—",
                margin:
                  p.values &&
                  Number.isFinite(p.values.p95_ttft_ms) &&
                  Number.isFinite(latest.slo_p95_ttft_ms)
                    ? seconds(p.values.p95_ttft_ms - latest.slo_p95_ttft_ms)
                    : "—",
                throughput: p.values
                  ? number(p.values.completed_requests_per_second, 2)
                  : "—",
                state: p.values
                  ? "Evaluable"
                  : reasonText
                    ? `Sin previsión: ${reasonText}`
                    : "Sin previsión",
              };
            })}
            columns={[
              { key: "profile", label: "Perfil", sortable: false },
              {
                key: "p95",
                label: "P95 previsto",
                numeric: true,
                sortable: false,
              },
              {
                key: "margin",
                label: `Margen sobre ${number(latest.slo_p95_ttft_ms, 0)} ms`,
                numeric: true,
                sortable: false,
              },
              {
                key: "throughput",
                label: "Completadas/s",
                numeric: true,
                sortable: false,
              },
              { key: "state", label: "Estado", sortable: false },
            ]}
          />
          <p>
            <strong>
              {decisions[advice.decision] ?? advice.decision}
              {advice.decision === "change" && advice.profile
                ? ` ${profileShort[advice.profile] ?? advice.profile}`
                : ""}
            </strong>
            . {explain(advice.reasons?.[0] ?? null)}
            {advice.limitations?.includes("no_profile_meets_slo") &&
              ` Ningún perfil alcanza ${number(latest.slo_p95_ttft_ms, 0)} ms.`}
          </p>
          {control &&
            advice.decision === "change" &&
            advice.profile &&
            effective === latest.current_profile && (
              <ConfirmChange
                experimentId={experimentId}
                current={effective}
                target={advice.profile}
                profiles={profileSpecs}
                forecastIndex={latest.index}
                onAccepted={onAccepted}
              />
            )}
        </>
      )}
    </>
  );
  if (standalone) {
    return (
      <Panel title="Previsión de la próxima ventana" meta={badge}>
        {body}
      </Panel>
    );
  }
  return (
    <section
      className="subsection"
      aria-label="Previsión de la próxima ventana"
    >
      <div className="subsection-header">
        <h3>Previsión de la próxima ventana</h3>
        {badge}
      </div>
      {body}
    </section>
  );
}
