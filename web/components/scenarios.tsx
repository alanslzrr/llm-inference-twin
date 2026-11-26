"use client";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { date, number, percent, seconds, useRead } from "../lib/observation";
import { Details, Panel } from "./page";
import { ChangeStatus, ConfirmChange } from "./profile-change";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { DataTable } from "./ui/data-table";
import { Input } from "./ui/input";
import { Select } from "./ui/select";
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

function explain(scenario: Scenario, code: string) {
  const slo = `${scenario.assumptions.slo_p95_ttft_ms} ms`;
  const tolerance = percent(scenario.assumptions.change_tolerance);
  if (code === "current_meets_slo") return `El perfil actual cumple ${slo}.`;
  if (code === "improvement_exceeds_tolerance")
    return `El perfil actual supera ${slo} y el otro reduce el P95 más de un ${tolerance}.`;
  if (code === "difference_within_tolerance")
    return `El perfil actual supera ${slo}, pero el otro no reduce el P95 más de un ${tolerance}.`;
  const [kind, profile] = code.split(":");
  if (kind === "profile_not_evaluable") return `${profile} no es evaluable.`;
  return code;
}
const decision = (r: Scenario["recommendation"]) =>
  r.decision === "keep"
    ? `Mantener ${r.profile}`
    : r.decision === "change"
      ? `Cambiar a ${r.profile}`
      : "No evaluable";

type Control = {
  experimentId: string | null;
  effective: string | null;
  pendingId: string | null;
  profiles?: Record<string, { max_num_seqs: number }>;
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
        Se aplica mientras un experimento reproduce su carga con{" "}
        {input.current_profile}.
      </p>
    );
  return (
    <ConfirmChange
      experimentId={control.experimentId}
      current={control.effective}
      target={r.profile!}
      profiles={control.profiles}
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
  const { recommendation: r, input, assumptions } = scenario;
  const change =
    input.load_factor === 1 || input.change_seconds === 0
      ? "Sin cambio"
      : `${input.load_factor > 1 ? "+" : ""}${number((input.load_factor - 1) * 100, 0)} % entre ${input.change_start_s} y ${input.change_start_s + input.change_seconds} s`;
  return (
    <section className="subsection" aria-label="Resultado del escenario">
      <div className="subsection-header">
        <h3>{decision(r)}</h3>
        <Badge tone={scenario.current ? "success" : "warning"}>
          {scenario.current ? "Vigente" : "Caducado"}
        </Badge>
      </div>
      {!scenario.current && (
        <p role="alert" className="form-error">
          Calculado con otra versión de la referencia. Vuelve a calcularlo.
        </p>
      )}
      <ul className="reasons">
        {r.reasons.map((code) => (
          <li key={code}>{explain(scenario, code)}</li>
        ))}
        {r.limitations.includes("no_profile_meets_slo") && (
          <li>Ningún perfil cumple {assumptions.slo_p95_ttft_ms} ms.</li>
        )}
      </ul>
      <Details
        compact
        items={[
          [
            "Carga",
            `${scenario.source.run_id.slice(0, 8)} · ${scenario.source.profile} · ${roles[scenario.source.role] ?? scenario.source.role}`,
          ],
          ["Cambio de llegadas", change],
          [
            "Horizonte",
            `${input.horizon_seconds} s · ventanas de ${assumptions.window_seconds} s · cola vacía`,
          ],
          ["Calculado", date(scenario.created_at)],
        ]}
      />
      <DataTable
        label="Estimación por perfil"
        rowKey="key"
        rows={scenario.profiles.flatMap((p) =>
          p.windows.map((w) => ({
            key: `${p.profile}-${w.index}`,
            profile: p.profile,
            window: w.index + 1,
            samples: w.sample_count,
            p95: w.predicted?.p95_ttft_ms ?? null,
            margin: w.predicted
              ? w.predicted.p95_ttft_ms - assumptions.slo_p95_ttft_ms
              : null,
            throughput: w.predicted?.completed_requests_per_second ?? null,
            observed: w.observed
              ? `${seconds(w.observed.p95_ttft_ms)} · ${percent(w.relative_errors?.p95_ttft_ms)}`
              : "—",
            state: w.evaluable
              ? "Evaluable"
              : `${abstentions[w.reason ?? ""] ?? w.reason}${
                  w.outside.length
                    ? `: ${w.outside.map((k) => features[k] ?? k).join(", ")}`
                    : ""
                }`,
          })),
        )}
        columns={[
          { key: "profile", label: "Perfil" },
          { key: "window", label: "Ventana", numeric: true },
          { key: "samples", label: "Envíos", numeric: true },
          {
            key: "p95",
            label: "P95 previsto",
            numeric: true,
            render: (v) => seconds(v as number | null),
          },
          {
            key: "margin",
            label: `Margen sobre ${assumptions.slo_p95_ttft_ms} ms`,
            numeric: true,
            render: (v) => seconds(v as number | null),
          },
          {
            key: "throughput",
            label: "Completadas/s",
            numeric: true,
            render: (v) => number(v),
          },
          { key: "observed", label: "Observado · error", sortable: false },
          { key: "state", label: "Estado", sortable: false },
        ]}
      />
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
  const requestedScenario = useSearchParams().get("scenario");
  const sources = useRead<Source[]>("/api/scenarios/sources", 0);
  const history = useRead<Scenario[]>("/api/scenarios?limit=10", 0);
  const requested = useRead<Scenario>(
    requestedScenario ? `/api/scenarios/${requestedScenario}` : null,
    0,
  );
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
  const shown =
    selected ??
    (requestedScenario
      ? (history.data?.find((s) => s.id === requestedScenario) ??
        requested.data)
      : null) ??
    history.data?.[0] ??
    null;
  return (
    <Panel title="Escenarios" label="Escenarios y recomendación">
      {(error || sources.error) && (
        <p role="alert" className="form-error">
          {error || sources.error}
        </p>
      )}
      <div className="filters">
        <Select
          label="Carga registrada"
          value={form.source_run_id || undefined}
          onValueChange={(value) => set("source_run_id", value)}
          options={(sources.data ?? []).map((s) => ({
            value: s.run_id,
            label: `${s.run_id.slice(0, 8)} · ${s.profile} · ${roles[s.role] ?? s.role} · ${s.requests} peticiones`,
          }))}
        />
        <Select
          label="Perfil actual"
          value={form.current_profile}
          onValueChange={(value) => set("current_profile", value)}
          options={[
            { value: "serial", label: "Serial · 1 secuencia" },
            { value: "concurrent", label: "Concurrente · 4 secuencias" },
          ]}
        />
        <Input
          label="Cambio de llegadas (%)"
          type="number"
          min={-50}
          max={100}
          step={5}
          value={form.change_percent}
          onChange={(e) => set("change_percent", e.target.value)}
        />
        <Input
          label="Inicio del cambio (s)"
          type="number"
          min={0}
          step={60}
          value={form.change_start_s}
          onChange={(e) => set("change_start_s", e.target.value)}
        />
        <Input
          label="Duración del cambio (s)"
          type="number"
          min={0}
          step={60}
          value={form.change_seconds}
          onChange={(e) => set("change_seconds", e.target.value)}
        />
        <Select
          label="Horizonte"
          value={String(form.horizon_seconds)}
          onValueChange={(value) => set("horizon_seconds", value)}
          options={[
            { value: "600", label: "600 s · una ventana" },
            { value: "1200", label: "1200 s · dos ventanas" },
          ]}
        />
        <Button
          loading={busy}
          disabled={!form.source_run_id}
          onClick={() => void calculate()}
        >
          Calcular escenario
        </Button>
      </div>
      {shown && <Result scenario={shown} control={control} />}
      {!!history.data?.length && (
        <section className="subsection" aria-labelledby="saved-title">
          <h3 id="saved-title">Escenarios guardados</h3>
          <DataTable
            label="Historial de escenarios"
            rowKey="id"
            rows={history.data}
            columns={[
              {
                key: "created_at",
                label: "Calculado",
                render: (_, s) => (
                  <button
                    type="button"
                    className="row-link"
                    aria-pressed={shown?.id === s.id}
                    onClick={() => setSelected(s)}
                  >
                    {date(s.created_at)}
                  </button>
                ),
              },
              {
                key: "source",
                label: "Carga",
                sortable: false,
                render: (_, s) => s.source.run_id.slice(0, 8),
              },
              {
                key: "recommendation",
                label: "Recomendación",
                sortable: false,
                render: (_, s) => decision(s.recommendation),
              },
              {
                key: "current",
                label: "Vigencia",
                render: (v) => (v ? "Vigente" : "Caducado"),
              },
            ]}
          />
        </section>
      )}
    </Panel>
  );
}
