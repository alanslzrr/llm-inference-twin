"use client";
import Link from "next/link";
import { ArrowClockwise } from "@phosphor-icons/react";
import {
  date,
  number,
  useContextLink,
  useRead,
  type Observation,
} from "../lib/observation";
import { Scenarios } from "./scenarios";
type Report = {
  status: string;
  calibrated: boolean;
  quality: string;
  reason: string | null;
  updated_at: string | null;
  campaign: string | null;
  candidate_version: string | null;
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
    parameters: Record<string, number> | null;
    metrics: {
      mode: string;
      coverage: number;
      total_windows: number;
      predicted_windows: number;
      errors: Record<
        string,
        {
          median: number | null;
          maximum: number | null;
          within_limit_fraction: number | null;
        }
      >;
      passes: boolean;
    }[];
  }[];
  trial_outcomes: {
    run_id: string;
    trial_id: string;
    stage: string;
    state: string;
  }[];
  test_reserved: boolean;
};
const labels: Record<string, string> = {
  not_prepared: "Pendiente de preparación",
  campaign_incomplete: "Campaña incompleta",
  insufficient_validation: "Validación insuficiente",
  ready_to_freeze: "Candidato pendiente de congelar",
  frozen_for_test: "Modelo congelado · test pendiente",
  unavailable: "Evidencia no verificable",
};
export function SectionContent() {
  const link = useContextLink();
  const { data, error, refresh } = useRead<Report>("/api/calibration");
  const observation = useRead<Observation>("/api/observation");
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">MODELO EMPÍRICO</p>
          <h1>Gemelo</h1>
          <p>Campaña experimental, validación de perfiles y escenarios.</p>
        </div>
        <button className="button secondary" onClick={refresh}>
          <ArrowClockwise size={17} aria-hidden />
          Actualizar
        </button>
      </div>
      {error && (
        <p role="alert" className="experiment-alert">
          No se pudo actualizar la calibración. La última lectura puede estar
          desactualizada.
        </p>
      )}
      <section className="panel observation-panel">
        <div className="panel-heading">
          <h2>Estado de calibración</h2>
          <span className="badge neutral">
            {data && !error
              ? (labels[data.status] ?? data.status)
              : "Sin estado actual confirmado"}
          </span>
        </div>
        {!data ? (
          <p>Consultando evidencia…</p>
        ) : (
          <>
            <p>
              {data.calibrated && !error
                ? "Referencia congelada."
                : "Perfiles pendientes de calibración validada. No hay predicciones habilitadas."}
            </p>
            {data.reason && <p>{data.reason}</p>}
            {data.updated_at && (
              <p className="muted">
                Informe guardado: {date(data.updated_at)} · {data.campaign}
              </p>
            )}
            <div className="metric-grid live-metrics">
              <section className="metric">
                <p>Ensayos registrados</p>
                <div>
                  <strong>{data.recorded_trials}</strong>
                  <span>de {data.planned_trials} previstos</span>
                </div>
                <small>Incluye fallos; registrar no equivale a validar.</small>
              </section>
              <section className="metric">
                <p>Errores máximos objetivo</p>
                <div>
                  <strong>
                    {number(data.error_limits.p95_ttft_ms * 100, 0)} % /{" "}
                    {number(
                      data.error_limits.completed_requests_per_second * 100,
                      0,
                    )}{" "}
                    %
                  </strong>
                </div>
                <small>
                  P95 de TTFT / solicitudes completadas por segundo.
                </small>
              </section>
              <section className="metric">
                <p>Cobertura mínima de ajuste</p>
                <div>
                  <strong>{number(data.minimum_coverage * 100, 0)} %</strong>
                </div>
                <small>
                  Por perfil y con carga conocida, entre las oportunidades de
                  evaluación.
                </small>
              </section>
            </div>
            {!!Object.keys(data.profiles).length && (
              <div
                className="table-scroll"
                role="region"
                aria-label="Suficiencia por perfil"
                tabIndex={0}
              >
                <table>
                  <caption>
                    Solo ventanas válidas y con al menos 100 envíos
                  </caption>
                  <thead>
                    <tr>
                      <th>Perfil</th>
                      <th>Ejecuciones de calibración válidas</th>
                      <th>Ventanas de calibración</th>
                      <th>Ventanas de ajuste</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(data.profiles).map(([profile, p]) => (
                      <tr key={profile}>
                        <th>{profile}</th>
                        <td>{p.calibration_runs}</td>
                        <td>{p.evaluable_calibration_windows}</td>
                        <td>{p.evaluable_tuning_windows}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {Object.entries(data.profiles).some(
              ([, p]) => Object.keys(p.domain ?? {}).length > 0,
            ) && (
              <section aria-label="Dominio medido">
                <h3>Dominio observado por perfil</h3>
                <p>
                  Estos rangos describen la calibración. Fuera de ellos, la
                  referencia se abstiene.
                </p>
                {Object.entries(data.profiles).map(([profile, p]) => (
                  <details key={profile}>
                    <summary>{profile} · rangos de entrada</summary>
                    <dl>
                      {Object.entries(p.domain ?? {}).map(([key, bounds]) => (
                        <div key={key}>
                          <dt>
                            {{
                              arrival_rate: "Llegadas (solicitudes/s)",
                              input_tokens_per_second:
                                "Entrada ofrecida (tokens/s)",
                              output_tokens_per_second:
                                "Salida ofrecida (tokens/s)",
                              initial_outstanding:
                                "Peticiones cliente pendientes",
                            }[key] ?? key}
                          </dt>
                          <dd>
                            {number(bounds[0])} – {number(bounds[1])}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                ))}
              </section>
            )}
            <p>
              Las pruebas iniciales comprueban la admisión y la medición. La
              calibración necesita repeticiones independientes; el ajuste
              utiliza otro intervalo temporal. El test final permanece
              reservado.
            </p>
            {!!data.candidate_evaluations.length && (
              <>
                <h3>Error y cobertura observados en ajuste</h3>
                <p className="muted">
                  Simulación del planificador del motor con parámetros ajustados
                  en calibración. Oráculo: carga futura conocida. Causal:
                  información disponible en el instante de predecir.
                  Persistencia: métricas de la ventana anterior. La primera
                  ventana inicializa el historial.
                </p>
                <div
                  className="table-scroll"
                  tabIndex={0}
                  role="region"
                  aria-label="Evaluación de candidatos"
                >
                  <table>
                    <thead>
                      <tr>
                        <th>Perfil</th>
                        <th>Modo</th>
                        <th>Ventanas predichas / evaluadas</th>
                        <th>Cobertura</th>
                        <th>Error máximo TTFT</th>
                        <th>Error máximo rendimiento</th>
                        <th>Criterios</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.candidate_evaluations.flatMap((c) =>
                        c.metrics.map((m) => (
                          <tr key={`${c.profile}-${m.mode}`}>
                            <th>{c.profile}</th>
                            <td>
                              {
                                {
                                  oracle: "Oráculo",
                                  causal: "Causal",
                                  persistence: "Persistencia",
                                }[m.mode]
                              }
                            </td>
                            <td>
                              {m.predicted_windows} / {m.total_windows}
                            </td>
                            <td>
                              {m.total_windows
                                ? `${number(m.coverage * 100)} %`
                                : "—"}
                            </td>
                            <td>
                              {m.errors.p95_ttft_ms.maximum === null
                                ? "—"
                                : `${number(m.errors.p95_ttft_ms.maximum * 100)} %`}
                            </td>
                            <td>
                              {m.errors.completed_requests_per_second
                                .maximum === null
                                ? "—"
                                : `${number(m.errors.completed_requests_per_second.maximum * 100)} %`}
                            </td>
                            <td>
                              {m.mode !== "oracle"
                                ? "Informativo"
                                : c.accepted
                                  ? "Superados"
                                  : m.total_windows
                                    ? "No superados"
                                    : "Pendientes"}
                            </td>
                          </tr>
                        )),
                      )}
                    </tbody>
                  </table>
                </div>
                <p>
                  «—» indica que no hay un error medible. La abstención reduce
                  cobertura; no cuenta como predicción acertada. El modelo debe
                  superar los criterios con carga conocida por separado para
                  ambos perfiles; el pronóstico causal y la persistencia se
                  publican sin decidir la congelación.
                </p>
              </>
            )}
            {!!data.trial_outcomes.length && (
              <>
                <h3>Ensayos de la campaña</h3>
                <ul className="activity-list">
                  {data.trial_outcomes.map((run) => (
                    <li key={run.run_id}>
                      <strong>{run.trial_id}</strong>
                      <p>
                        Etapa: {run.stage} · resultado: {run.state}
                      </p>
                      <Link href={link("/experimentos", run.run_id)}>
                        Revisar ejecución {run.run_id}
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
        <div className="context-links">
          <Link href={link("/resumen")}>Volver al resumen</Link>
          <Link href={link("/experimentos")}>Ver mediciones</Link>
        </div>
      </section>
      {data?.calibrated && !error ? (
        <Scenarios
          profile={observation.data?.engine.effective_profile ?? null}
          control={{
            experimentId: observation.data?.active_experiment_id ?? null,
            effective: observation.data?.engine.effective_profile ?? null,
            pendingId: observation.data?.pending_change_id ?? null,
          }}
        />
      ) : (
        <p className="section-note">
          Los escenarios necesitan una referencia congelada.
        </p>
      )}
    </>
  );
}
