"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import {
  date,
  number,
  percent,
  useContextLink,
  useObservation,
  useRead,
} from "../lib/observation";
import {
  calibrationStatuses,
  label,
  plural,
  profileShort,
  states,
} from "../lib/labels";
import { RefreshButton } from "./engine";
import { PageHeader, Panel } from "./page";
import { Scenarios } from "./scenarios";
import { Badge } from "./ui/badge";
import { BarChart } from "./ui/bar-chart";
import { DataTable } from "./ui/data-table";
import { MetricCard } from "./ui/metric-card";
import { PresenceSwap } from "./ui/presence";
import { SegmentedControl } from "./ui/segmented-control";
import { SkeletonBlock, SkeletonCard, SkeletonTable } from "./ui/skeleton";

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
const modes: Record<string, string> = {
  oracle: "Con carga conocida (oráculo)",
  causal: "Solo historial previo (causal)",
  persistence: "Sin modelo (persistencia)",
};
const features: [string, string][] = [
  ["arrival_rate", "Llegadas/s"],
  ["input_tokens_per_second", "Entrada (tokens/s)"],
  ["output_tokens_per_second", "Salida (tokens/s)"],
  ["initial_outstanding", "Pendientes iniciales"],
];

export function Twin() {
  const link = useContextLink();
  const requestedScenario = useSearchParams().get("scenario");
  const { data, error, refresh } = useRead<Report>("/api/calibration", 0);
  const live = useObservation();
  const [view, setView] = useState<"scenarios" | "validation" | null>(
    requestedScenario ? "scenarios" : null,
  );
  const activeView =
    view ?? (data?.calibrated && !error ? "scenarios" : "validation");
  const [viewDirection, setViewDirection] = useState({
    view: activeView,
    direction: 1,
  });
  if (viewDirection.view !== activeView) {
    setViewDirection({
      view: activeView,
      direction: activeView === "validation" ? 1 : -1,
    });
  }
  const profiles = Object.entries(data?.profiles ?? {});

  const oracleBars = (data?.candidate_evaluations ?? [])
    .map((c) => {
      const oracle = c.metrics.find((m) => m.mode === "oracle");
      const err = oracle?.errors.p95_ttft_ms?.maximum;
      if (typeof err !== "number" || !Number.isFinite(err)) return null;
      return {
        key: c.profile,
        label: profileShort[c.profile] ?? c.profile,
        axisLabel:
          c.profile === "serial"
            ? "Serial (1)"
            : c.profile === "concurrent"
              ? "Concurrente (4)"
              : (profileShort[c.profile] ?? c.profile),
        value: Math.round(err * 1000) / 10,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
  const worstOracle = oracleBars.reduce<(typeof oracleBars)[number] | null>(
    (best, item) => (!best || item.value > best.value ? item : best),
    null,
  );

  return (
    <>
      <PageHeader
        title="Gemelo"
        description="Simula cambios de carga antes de tocar el motor y revisa la precisión validada del simulador."
        actions={
          <div className="page-actions">
            <Badge
              tone={data?.calibrated && !error ? "success" : "neutral"}
              dot
            >
              {data && !error
                ? label(calibrationStatuses, data.status)
                : "Sin estado"}
            </Badge>
            {error && <RefreshButton label="Reintentar" onClick={refresh} />}
          </div>
        }
      />

      {error && (
        <p role="alert" className="form-error">
          No se pudo leer la calibración del gemelo.
        </p>
      )}

      {data && !error ? (
        <div className="toolbar">
          <SegmentedControl
            label="Vista del gemelo"
            value={activeView}
            onValueChange={(next) =>
              setView(next as "scenarios" | "validation")
            }
            options={[
              {
                value: "scenarios",
                label: "Simulador de escenarios",
              },
              {
                value: "validation",
                label: "Calibración y validación",
              },
            ]}
          />
        </div>
      ) : (
        !error && (
          <div className="toolbar" aria-hidden="true">
            <SkeletonBlock width="100%" height="var(--control-height-md)" />
          </div>
        )
      )}

      <PresenceSwap
        viewKey={activeView}
        direction={viewDirection.direction}
        axis="x"
      >
        {activeView === "scenarios" ? (
          !data && !error ? (
            <Panel title="Simulador de escenarios">
              <div
                className="stack"
                role="status"
                aria-label="Cargando simulador de escenarios"
                aria-busy="true"
              >
                <SkeletonBlock width="70%" height="1.25rem" index={0} />
                <SkeletonBlock width="100%" height={140} index={1} />
                <SkeletonTable rows={3} columns={5} minHeight={180} />
              </div>
            </Panel>
          ) : data?.calibrated && !error ? (
            <Scenarios
              profile={live.data?.engine.effective_profile ?? null}
              control={{
                experimentId: live.data?.active_experiment_id ?? null,
                effective: live.data?.engine.effective_profile ?? null,
                pendingId: live.data?.pending_change_id ?? null,
                profiles: live.data?.selection.profiles,
              }}
            />
          ) : (
            <Panel title="Simulador de escenarios">
              <p className="muted">
                Los escenarios necesitan una referencia validada y congelada.
              </p>
            </Panel>
          )
        ) : (
          <Panel title="Calibración y validación">
            {!data ? (
              error ? (
                <p className="muted">
                  No hay datos de calibración disponibles.
                </p>
              ) : (
                <div
                  className="stack"
                  role="status"
                  aria-label="Cargando calibración y validación"
                  aria-busy="true"
                >
                  <div className="metrics" aria-hidden="true">
                    <SkeletonCard index={0} />
                    <SkeletonCard index={1} />
                    <SkeletonCard index={2} />
                  </div>
                  <SkeletonTable rows={2} columns={5} minHeight={160} />
                </div>
              )
            ) : (
              <>
                <p className="muted">
                  {data.calibrated
                    ? "Los parámetros del simulador superaron los límites de error en la partición de ajuste y permanecen bloqueados para mantener una evaluación imparcial."
                    : "Sin referencia validada: todavía no hay predicciones habilitadas."}
                </p>
                {data.reason && <p className="muted">{data.reason}</p>}
                <div className="metrics">
                  <MetricCard
                    label="Ensayos registrados"
                    value={data.recorded_trials}
                    context={`de ${number(data.planned_trials, 0)} ${plural(data.planned_trials, "previsto", "previstos")} en campaña`}
                  />
                  <MetricCard
                    label="Error máximo admitido"
                    value={
                      Number.isFinite(data.error_limits.p95_ttft_ms)
                        ? Math.round(data.error_limits.p95_ttft_ms * 100)
                        : null
                    }
                    suffix=" %"
                    context={`P95 de TTFT · ${number(data.error_limits.completed_requests_per_second * 100, 0)} % en completadas/s`}
                  />
                  <MetricCard
                    label="Cobertura mínima"
                    value={
                      Number.isFinite(data.minimum_coverage)
                        ? Math.round(data.minimum_coverage * 100)
                        : null
                    }
                    suffix=" %"
                    context="Ventanas de ajuste dentro del dominio calibrado"
                  />
                </div>

                {oracleBars.length > 0 && (
                  <div className="chart-box">
                    <h3>Error máximo de predicción en ajuste (P95 de TTFT)</h3>
                    <BarChart
                      label="Error máximo de P95 de TTFT en ajuste por perfil"
                      period={
                        worstOracle
                          ? `${worstOracle.label} · límite admitido ${number(data.error_limits.p95_ttft_ms * 100, 0)} %`
                          : `Límite admitido: ${number(data.error_limits.p95_ttft_ms * 100, 0)} % · menor es mejor`
                      }
                      unit="%"
                      averageLabel="Peor error máx. P95"
                      valueLabel="Error máx. P95"
                      categoryLabel="Perfil"
                      showAverage={false}
                      summaryValue={worstOracle?.value}
                      height={168}
                      formatValue={(v) => number(v, 1)}
                      data={oracleBars}
                    />
                  </div>
                )}

                {!!profiles.length && (
                  <section
                    className="subsection"
                    aria-labelledby="domain-title"
                  >
                    <h3 id="domain-title">Dominio calibrado por perfil</h3>
                    <p className="muted">
                      Rangos de tráfico observados durante la calibración. Si un
                      escenario supera estos límites, el gemelo se abstiene en
                      lugar de extrapolar.
                    </p>
                    <DataTable
                      label="Datos por perfil"
                      rowKey="profile"
                      rows={profiles.map(([profile, p]) => ({
                        profile: profileShort[profile] ?? profile,
                        runs: p.calibration_runs,
                        calibration: p.evaluable_calibration_windows,
                        tuning: p.evaluable_tuning_windows,
                        ...Object.fromEntries(
                          features.map(([key]) => [
                            key,
                            p.domain?.[key]
                              ? `${number(p.domain[key][0], 2)}–${number(p.domain[key][1], 2)}`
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
                        {
                          key: "tuning",
                          label: "Ventanas ajuste",
                          numeric: true,
                        },
                        ...features.map(([key, name]) => ({
                          key,
                          label: name,
                          numeric: true,
                          sortable: false,
                        })),
                      ]}
                    />
                  </section>
                )}

                {!!data.candidate_evaluations.length && (
                  <section
                    className="subsection"
                    aria-labelledby="tuning-title"
                  >
                    <h3 id="tuning-title">Evaluación por modo en ajuste</h3>
                    <p className="muted">
                      Solo el modo con carga conocida (usado al simular
                      escenarios) decide la validación; los modos causal y de
                      persistencia se muestran como referencia comparativa.
                    </p>
                    <DataTable
                      label="Evaluación de candidatos"
                      rowKey="key"
                      rows={data.candidate_evaluations.flatMap((c) =>
                        c.metrics.map((m) => ({
                          key: `${c.profile}-${m.mode}`,
                          profile: profileShort[c.profile] ?? c.profile,
                          mode: modes[m.mode] ?? m.mode,
                          windows: `${m.predicted_windows} / ${m.total_windows}`,
                          coverage: m.total_windows ? m.coverage : null,
                          ttft: m.errors.p95_ttft_ms?.maximum ?? null,
                          throughput:
                            m.errors.completed_requests_per_second?.maximum ??
                            null,
                          verdict:
                            m.mode !== "oracle"
                              ? "Referencia"
                              : c.accepted
                                ? "Superados"
                                : m.total_windows
                                  ? "No superados"
                                  : "Pendientes",
                        })),
                      )}
                      columns={[
                        { key: "profile", label: "Perfil" },
                        { key: "mode", label: "Modo de evaluación" },
                        {
                          key: "windows",
                          label: "Ventanas predichas",
                          numeric: true,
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
                  <details className="disclosure">
                    <summary>
                      <span>
                        Ensayos de la campaña ({data.trial_outcomes.length})
                      </span>
                      <span className="muted">Mostrar / ocultar detalle</span>
                    </summary>
                    <div className="disclosure-body">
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
                    </div>
                  </details>
                )}

                {(data.updated_at || data.campaign) && (
                  <p className="muted tabular-nums">
                    {[
                      data.updated_at
                        ? `Informe del ${date(data.updated_at)}`
                        : null,
                      data.campaign,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
              </>
            )}
          </Panel>
        )}
      </PresenceSwap>
    </>
  );
}
