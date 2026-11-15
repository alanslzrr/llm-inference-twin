"use client";
import Link from "next/link";
import {
  date,
  number,
  percent,
  useContextLink,
  useObservation,
  useRead,
} from "../lib/observation";
import { label, states } from "../lib/labels";
import { RefreshButton } from "./engine";
import { PageHeader, Panel } from "./page";
import { Scenarios } from "./scenarios";
import { Badge } from "./ui/badge";
import { DataTable } from "./ui/data-table";
import { MetricCard } from "./ui/metric-card";
type Report = {
  status: string;
  calibrated: boolean;
  reason: string | null;
  updated_at: string | null;
  campaign: string | null;
  planned_trials: number;
  recorded_trials: number;
  profiles: Record<
    string,
    {
      calibration_runs: number;
      domain?: Record<string, [number, number]>;
      evaluable_calibration_windows: number;
      evaluable_tuning_windows: number;
    }
  >;
  error_limits: { p95_ttft_ms: number; completed_requests_per_second: number };
  minimum_coverage: number;
  candidate_evaluations: {
    profile: string;
    accepted: boolean;
    metrics: {
      mode: string;
      coverage: number;
      total_windows: number;
      predicted_windows: number;
      errors: Record<string, { maximum: number | null }>;
    }[];
  }[];
  trial_outcomes: {
    run_id: string;
    trial_id: string;
    stage: string;
    state: string;
  }[];
};
const stages: Record<string, string> = {
  admission: "Admisión",
  calibration: "Calibración",
  tuning: "Ajuste",
};
const statuses: Record<string, string> = {
  not_prepared: "Sin preparar",
  campaign_incomplete: "Campaña incompleta",
  insufficient_validation: "Validación insuficiente",
  ready_to_freeze: "Lista para congelar",
  frozen_for_test: "Congelado",
  unavailable: "Evidencia no verificable",
};
const modes: Record<string, string> = {
  oracle: "Oráculo",
  causal: "Causal",
  persistence: "Persistencia",
};
const features: [string, string][] = [
  ["arrival_rate", "Llegadas/s"],
  ["input_tokens_per_second", "Entrada (tokens/s)"],
  ["output_tokens_per_second", "Salida (tokens/s)"],
  ["initial_outstanding", "Pendientes"],
];

export function Twin() {
  const link = useContextLink();
  const { data, error, refresh } = useRead<Report>("/api/calibration");
  const live = useObservation();
  const profiles = Object.entries(data?.profiles ?? {});
  return (
    <>
      <PageHeader
        title="Gemelo"
        actions={<RefreshButton onClick={refresh} />}
      />
      <Panel
        title="Calibración"
        meta={
          <Badge tone={data?.calibrated && !error ? "success" : "neutral"}>
            {data && !error
              ? (statuses[data.status] ?? data.status)
              : "Sin estado"}
          </Badge>
        }
      >
        {error && (
          <p role="alert" className="form-error">
            No se pudo actualizar la calibración.
          </p>
        )}
        {!data ? (
          <p className="muted">Cargando…</p>
        ) : (
          <>
            {!data.calibrated && (
              <p>Sin referencia congelada: no hay predicciones.</p>
            )}
            {data.reason && <p className="muted">{data.reason}</p>}
            <div className="metrics">
              <MetricCard
                label="Ensayos registrados"
                value={data.recorded_trials}
                context={`de ${data.planned_trials} previstos`}
              />
              <MetricCard
                label="Error máximo admitido"
                value={Math.round(data.error_limits.p95_ttft_ms * 100)}
                suffix=" %"
                context={`P95 de TTFT · ${number(data.error_limits.completed_requests_per_second * 100, 0)} % en completadas/s`}
              />
              <MetricCard
                label="Cobertura mínima"
                value={Math.round(data.minimum_coverage * 100)}
                suffix=" %"
                context="Ventanas de ajuste con predicción"
              />
            </div>
            {!!profiles.length && (
              <DataTable
                label="Datos por perfil"
                rowKey="profile"
                rows={profiles.map(([profile, p]) => ({
                  profile,
                  runs: p.calibration_runs,
                  calibration: p.evaluable_calibration_windows,
                  tuning: p.evaluable_tuning_windows,
                  ...Object.fromEntries(
                    features.map(([key]) => [
                      key,
                      p.domain?.[key]
                        ? `${number(p.domain[key][0])}–${number(p.domain[key][1])}`
                        : "—",
                    ]),
                  ),
                }))}
                columns={[
                  { key: "profile", label: "Perfil" },
                  { key: "runs", label: "Ejecuciones", numeric: true },
                  {
                    key: "calibration",
                    label: "Ventanas calibración",
                    numeric: true,
                  },
                  { key: "tuning", label: "Ventanas ajuste", numeric: true },
                  ...features.map(([key, name]) => ({
                    key,
                    label: name,
                    sortable: false,
                  })),
                ]}
              />
            )}
            {!!data.candidate_evaluations.length && (
              <section className="subsection" aria-labelledby="tuning-title">
                <h3 id="tuning-title">Error en ajuste</h3>
                <p className="muted">
                  Oráculo conoce la carga real; causal usa lo observado hasta la
                  ventana; persistencia repite la ventana anterior. Solo el
                  oráculo decide la congelación.
                </p>
                <DataTable
                  label="Evaluación de candidatos"
                  rowKey="key"
                  rows={data.candidate_evaluations.flatMap((c) =>
                    c.metrics.map((m) => ({
                      key: `${c.profile}-${m.mode}`,
                      profile: c.profile,
                      mode: modes[m.mode] ?? m.mode,
                      windows: `${m.predicted_windows} / ${m.total_windows}`,
                      coverage: m.total_windows ? m.coverage : null,
                      ttft: m.errors.p95_ttft_ms?.maximum ?? null,
                      throughput:
                        m.errors.completed_requests_per_second?.maximum ?? null,
                      verdict:
                        m.mode !== "oracle"
                          ? "Informativo"
                          : c.accepted
                            ? "Superados"
                            : m.total_windows
                              ? "No superados"
                              : "Pendientes",
                    })),
                  )}
                  columns={[
                    { key: "profile", label: "Perfil" },
                    { key: "mode", label: "Modo" },
                    {
                      key: "windows",
                      label: "Predichas / total",
                      sortable: false,
                    },
                    {
                      key: "coverage",
                      label: "Cobertura",
                      numeric: true,
                      render: (v) => percent(v as number | null),
                    },
                    {
                      key: "ttft",
                      label: "Error máx. P95",
                      numeric: true,
                      render: (v) => percent(v as number | null),
                    },
                    {
                      key: "throughput",
                      label: "Error máx. completadas/s",
                      numeric: true,
                      render: (v) => percent(v as number | null),
                    },
                    { key: "verdict", label: "Criterios" },
                  ]}
                />
              </section>
            )}
            {!!data.trial_outcomes.length && (
              <section className="subsection" aria-labelledby="trials-title">
                <h3 id="trials-title">Ensayos de la campaña</h3>
                <DataTable
                  label="Ensayos"
                  rowKey="run_id"
                  rows={data.trial_outcomes}
                  columns={[
                    { key: "trial_id", label: "Ensayo" },
                    {
                      key: "stage",
                      label: "Etapa",
                      render: (v) => label(stages, String(v)),
                    },
                    {
                      key: "state",
                      label: "Resultado",
                      render: (v) => label(states, String(v)),
                    },
                    {
                      key: "run_id",
                      label: "Ejecución",
                      sortable: false,
                      render: (v) => (
                        <Link
                          href={link("/experimentos", String(v))}
                          title={String(v)}
                        >
                          {String(v).slice(0, 8)}
                        </Link>
                      ),
                    },
                  ]}
                />
              </section>
            )}
            {data.updated_at && (
              <p className="muted">
                Informe del {date(data.updated_at)} · {data.campaign}
              </p>
            )}
          </>
        )}
      </Panel>
      {data?.calibrated && !error ? (
        <Scenarios
          profile={live.data?.engine.effective_profile ?? null}
          control={{
            experimentId: live.data?.active_experiment_id ?? null,
            effective: live.data?.engine.effective_profile ?? null,
            pendingId: live.data?.pending_change_id ?? null,
          }}
        />
      ) : (
        <p className="muted">
          Los escenarios necesitan una referencia congelada.
        </p>
      )}
    </>
  );
}
