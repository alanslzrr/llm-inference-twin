"use client";
import { useEffect, useState } from "react";
import { date, number, useRead } from "../lib/observation";
import { ChangeStatus, ConfirmChange } from "./profile-change";
type Values = { p95_ttft_ms: number; completed_requests_per_second: number };
type Window = {
  index: number;
  sample_count: number;
  outside: string[];
  evaluable: boolean;
  reason: string | null;
  predicted: Values | null;
  observed: Values | null;
  relative_errors: Partial<Values> | null;
};
type Forecast = {
  profile: string;
  evaluable: boolean;
  worst_p95_ttft_ms: number | null;
  slo_margin_ms: number | null;
  windows: Window[];
};
type Scenario = {
  id: string;
  created_at: string;
  input: {
    source_run_id: string;
    current_profile: string;
    load_factor: number;
    change_start_s: number;
    change_seconds: number;
    horizon_seconds: number;
  };
  assumptions: {
    window_seconds: number;
    slo_p95_ttft_ms: number;
    change_tolerance: number;
  };
  source: { run_id: string; profile: string; role: string };
  profiles: Forecast[];
  recommendation: {
    decision: string;
    profile: string | null;
    reasons: string[];
    limitations: string[];
  };
  current: boolean;
};
type Source = {
  run_id: string;
  profile: string;
  duration_seconds: number;
  requests: number;
  role: string;
  started_at: string;
};
const roles: Record<string, string> = {
  admission: "admisión",
  calibration: "calibración",
  tuning: "ajuste",
  independent: "independiente",
};
const abstentions: Record<string, string> = {
  outside_training_bounds: "Fuera del dominio calibrado",
  insufficient_samples: "Menos de 100 envíos",
  profile_without_calibration: "Perfil sin calibración",
  empty_forecast_cohort: "Sin envíos en la ventana",
  missing_or_invalid_features: "Carga no válida",
};
const features: Record<string, string> = {
  arrival_rate: "llegadas",
  input_tokens_per_second: "entrada ofrecida",
  output_tokens_per_second: "salida ofrecida",
  initial_outstanding: "peticiones pendientes",
};
const percent = (value: number | null | undefined) =>
  typeof value === "number" ? `${number(value * 100, 1)} %` : "—";
const seconds = (ms: number | null) =>
  ms === null ? "—" : `${number(ms / 1000, 2)} s`;

function explain(scenario: Scenario, code: string) {
  const slo = `${scenario.assumptions.slo_p95_ttft_ms} ms`;
  const tolerance = percent(scenario.assumptions.change_tolerance);
  if (code === "current_meets_slo") return `El perfil actual cumple ${slo}.`;
  if (code === "improvement_exceeds_tolerance")
    return `El perfil actual incumple ${slo} y el otro reduce el P95 más de un ${tolerance}.`;
  if (code === "difference_within_tolerance")
    return `El perfil actual incumple ${slo}, pero el otro no reduce el P95 más de un ${tolerance}.`;
  const [kind, profile] = code.split(":");
  if (kind === "profile_not_evaluable") return `${profile} no es evaluable.`;
  return code;
}

type Control = {
  experimentId: string | null;
  effective: string | null;
  pendingId: string | null;
};

function Apply({
  scenario,
  control,
}: {
  scenario: Scenario;
  control: Control;
}) {
  const [followed, setFollowed] = useState<string | null>(null);
  const { recommendation: r, input } = scenario;
  const shown = control.pendingId ?? followed;
  if (shown) return <ChangeStatus key={shown} id={shown} />;
  if (!control.experimentId || control.effective !== input.current_profile)
    return (
      <p className="muted">
        Se aplica mientras un experimento reproduce su carga con el perfil{" "}
        {input.current_profile}.
      </p>
    );
  return (
    <ConfirmChange
      experimentId={control.experimentId}
      current={control.effective}
      target={r.profile!}
      scenarioId={scenario.id}
      onAccepted={setFollowed}
    />
  );
}

function Result({
  scenario,
  control,
}: {
  scenario: Scenario;
  control: Control;
}) {
  const { recommendation: r, input } = scenario;
  const change =
    input.load_factor === 1 || input.change_seconds === 0
      ? "Sin cambio"
      : `${input.load_factor > 1 ? "+" : ""}${number((input.load_factor - 1) * 100, 0)} % entre ${input.change_start_s} y ${input.change_start_s + input.change_seconds} s`;
  return (
    <section aria-label="Resultado del escenario">
      <div className="panel-heading">
        <h3>
          {r.decision === "keep"
            ? `Mantener ${r.profile}`
            : r.decision === "change"
              ? `Cambiar a ${r.profile}`
              : "No evaluable"}
        </h3>
        <span className="badge neutral">
          {scenario.current ? "Vigente" : "Caducada"}
        </span>
      </div>
      {!scenario.current && (
        <p role="alert" className="experiment-alert">
          Calculado con otra versión de la referencia. Vuelve a calcularlo.
        </p>
      )}
      <ul>
        {r.reasons.map((code) => (
          <li key={code}>{explain(scenario, code)}</li>
        ))}
        {r.limitations.includes("no_profile_meets_slo") && (
          <li>
            Ningún perfil cumple {scenario.assumptions.slo_p95_ttft_ms} ms.
          </li>
        )}
      </ul>
      <dl className="asset-detail">
        <div>
          <dt>Carga registrada</dt>
          <dd>
            {scenario.source.run_id} · perfil {scenario.source.profile} ·{" "}
            {roles[scenario.source.role] ?? scenario.source.role}
          </dd>
        </div>
        <div>
          <dt>Cambio de carga</dt>
          <dd>{change}</dd>
        </div>
        <div>
          <dt>Horizonte y estado inicial</dt>
          <dd>
            {input.horizon_seconds} s en ventanas de{" "}
            {scenario.assumptions.window_seconds} s · motor caliente y cola
            vacía · perfil actual {input.current_profile}
          </dd>
        </div>
        <div>
          <dt>Calculado</dt>
          <dd>{date(scenario.created_at)}</dd>
        </div>
      </dl>
      <div
        className="table-scroll"
        role="region"
        aria-label="Estimación por perfil"
        tabIndex={0}
      >
        <table>
          <caption>
            P95 de TTFT y solicitudes completadas por segundo previstas por
            ventana
          </caption>
          <thead>
            <tr>
              <th>Perfil</th>
              <th>Ventana</th>
              <th>Envíos</th>
              <th>P95 previsto</th>
              <th>Margen frente a {scenario.assumptions.slo_p95_ttft_ms} ms</th>
              <th>Rendimiento previsto</th>
              <th>P95 observado · error</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            {scenario.profiles.flatMap((p) =>
              p.windows.map((w) => (
                <tr key={`${p.profile}-${w.index}`}>
                  <th>{p.profile}</th>
                  <td>{w.index + 1}</td>
                  <td>{w.sample_count}</td>
                  <td>{seconds(w.predicted?.p95_ttft_ms ?? null)}</td>
                  <td>
                    {w.predicted
                      ? seconds(
                          w.predicted.p95_ttft_ms -
                            scenario.assumptions.slo_p95_ttft_ms,
                        )
                      : "—"}
                  </td>
                  <td>
                    {w.predicted
                      ? `${number(w.predicted.completed_requests_per_second)} /s`
                      : "—"}
                  </td>
                  <td>
                    {w.observed
                      ? `${seconds(w.observed.p95_ttft_ms)} · ${percent(w.relative_errors?.p95_ttft_ms)}`
                      : "—"}
                  </td>
                  <td>
                    {w.evaluable
                      ? "Evaluable"
                      : `${abstentions[w.reason ?? ""] ?? w.reason}${
                          w.outside.length
                            ? `: ${w.outside.map((k) => features[k] ?? k).join(", ")}`
                            : ""
                        }`}
                  </td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </div>
      <p className="muted">
        Lo observado solo aparece con la misma carga, perfil y ventana.
      </p>
      {r.decision === "change" && scenario.current && (
        <Apply key={scenario.id} scenario={scenario} control={control} />
      )}
    </section>
  );
}

export function Scenarios({
  profile,
  control,
}: {
  profile: string | null;
  control: Control;
}) {
  const sources = useRead<Source[]>("/api/scenarios/sources", 0);
  const history = useRead<Scenario[]>("/api/scenarios?limit=10", 0);
  const [form, setForm] = useState({
    source_run_id: "",
    current_profile: profile ?? "serial",
    change_percent: 40,
    change_start_s: 300,
    change_seconds: 300,
    horizon_seconds: 600,
  });
  const [selected, setSelected] = useState<Scenario | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const firstSource = sources.data?.[0]?.run_id;
  useEffect(() => {
    if (firstSource)
      setForm((old) =>
        old.source_run_id ? old : { ...old, source_run_id: firstSource },
      );
  }, [firstSource]);
  useEffect(() => {
    if (profile) setForm((old) => ({ ...old, current_profile: profile }));
  }, [profile]);
  const set = (key: keyof typeof form, value: string) =>
    setForm((old) => ({
      ...old,
      [key]:
        key === "source_run_id" || key === "current_profile"
          ? value
          : Number(value),
    }));
  async function calculate() {
    setBusy(true);
    setError(null);
    try {
      const { change_percent, ...rest } = form;
      const response = await fetch("/api/scenarios", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...rest,
          load_factor: 1 + change_percent / 100,
        }),
      });
      if (response.status === 401)
        window.location.replace("/acceso?reason=session");
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.message ?? "No se pudo calcular el escenario.");
      setSelected(body);
      history.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sin conexión");
    } finally {
      setBusy(false);
    }
  }
  const shown = selected ?? history.data?.[0] ?? null;
  return (
    <section className="panel observation-panel" aria-labelledby="scenarios">
      <div className="panel-heading">
        <h2 id="scenarios">Escenarios y recomendación</h2>
      </div>
      <p>
        Elige una carga medida y, si quieres, un cambio en sus llegadas. El
        gemelo estima ambos perfiles y recomienda mantener o cambiar.
      </p>
      {(error || sources.error) && (
        <p role="alert" className="experiment-alert">
          {error || sources.error}
        </p>
      )}
      <div className="observation-filters scenario-form">
        <label>
          Carga registrada
          <select
            value={form.source_run_id}
            onChange={(e) => set("source_run_id", e.target.value)}
          >
            {(sources.data ?? []).map((s) => (
              <option key={s.run_id} value={s.run_id}>
                {s.run_id.slice(0, 8)} · {s.profile} · {roles[s.role] ?? s.role}{" "}
                · {s.requests} peticiones · {s.duration_seconds} s
              </option>
            ))}
          </select>
        </label>
        <label>
          Perfil actual
          <select
            value={form.current_profile}
            onChange={(e) => set("current_profile", e.target.value)}
          >
            <option value="serial">Serial · 1 secuencia</option>
            <option value="concurrent">Concurrente · 4 secuencias</option>
          </select>
        </label>
        <label>
          Cambio de llegadas (%)
          <input
            type="number"
            min={-50}
            max={100}
            step={5}
            value={form.change_percent}
            onChange={(e) => set("change_percent", e.target.value)}
          />
        </label>
        <label>
          Inicio del cambio (s)
          <input
            type="number"
            min={0}
            step={60}
            value={form.change_start_s}
            onChange={(e) => set("change_start_s", e.target.value)}
          />
        </label>
        <label>
          Duración del cambio (s)
          <input
            type="number"
            min={0}
            step={60}
            value={form.change_seconds}
            onChange={(e) => set("change_seconds", e.target.value)}
          />
        </label>
        <label>
          Horizonte
          <select
            value={form.horizon_seconds}
            onChange={(e) => set("horizon_seconds", e.target.value)}
          >
            <option value={600}>600 s · una ventana</option>
            <option value={1200}>1200 s · dos ventanas</option>
          </select>
        </label>
        <button
          className="button primary"
          disabled={busy || !form.source_run_id}
          onClick={() => void calculate()}
        >
          Calcular escenario
        </button>
      </div>
      {shown && <Result scenario={shown} control={control} />}
      {!!history.data?.length && (
        <>
          <h3>Escenarios guardados</h3>
          <ul className="activity-list scenario-history">
            {history.data.map((s) => (
              <li key={s.id}>
                <button
                  className="text-link"
                  aria-pressed={shown?.id === s.id}
                  onClick={() => setSelected(s)}
                >
                  {date(s.created_at)} · {s.source.run_id.slice(0, 8)} ·{" "}
                  {s.recommendation.decision === "keep"
                    ? `mantener ${s.recommendation.profile}`
                    : s.recommendation.decision === "change"
                      ? `cambiar a ${s.recommendation.profile}`
                      : "no evaluable"}
                  {s.current ? "" : " · caducada"}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
