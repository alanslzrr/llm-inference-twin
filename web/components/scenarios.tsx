"use client";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { date, number, percent, seconds, useRead } from "../lib/observation";
import { loadLabel, plural, profileShort } from "../lib/labels";
import { Details, Panel } from "./page";
import { ChangeStatus, ConfirmChange } from "./profile-change";
import { Badge } from "./ui/badge";
import { BarChart } from "./ui/bar-chart";
import { Button } from "./ui/button";
import { DataTable } from "./ui/data-table";
import { Input } from "./ui/input";
import { CollapsePresence, PresenceSwap } from "./ui/presence";
import { Select } from "./ui/select";
import { SkeletonBlock, SkeletonTable } from "./ui/skeleton";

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
  source: {
    run_id: string;
    load_name?: string | null;
    profile: string;
    role: string;
  };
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
  load_name?: string | null;
  profile: string;
  duration_seconds: number;
  requests: number;
  role: string;
  started_at: string;
};
const abstentions: Record<string, string> = {
  outside_training_bounds: "Fuera del dominio calibrado",
  insufficient_samples: "Menos de 100 envíos",
  profile_without_calibration: "Perfil sin calibración",
  empty_forecast_cohort: "Sin envíos en la ventana",
  missing_or_invalid_features: "Carga no válida",
};
const features: Record<string, string> = {
  arrival_rate: "llegadas/s",
  input_tokens_per_second: "tokens de entrada/s",
  output_tokens_per_second: "tokens de salida/s",
  initial_outstanding: "peticiones pendientes",
};

function explain(scenario: Scenario, code: string) {
  const slo = `${number(scenario.assumptions.slo_p95_ttft_ms, 0)} ms`;
  const tolerance = percent(scenario.assumptions.change_tolerance);
  if (code === "current_meets_slo") return `El perfil actual cumple ${slo}.`;
  if (code === "improvement_exceeds_tolerance")
    return `El perfil actual supera ${slo} y la alternativa reduce el P95 previsto en más de un ${tolerance}.`;
  if (code === "difference_within_tolerance")
    return `El perfil actual supera ${slo}, pero la mejora estimada no supera el margen de error del gemelo (${tolerance}).`;
  const [kind, profile] = code.split(":");
  if (kind === "profile_not_evaluable")
    return `${profile ? (profileShort[profile] ?? profile) : "El perfil"} queda fuera del dominio evaluable.`;
  return code;
}

const decision = (r: Scenario["recommendation"]) =>
  r.decision === "keep"
    ? r.profile
      ? `Mantener ${profileShort[r.profile] ?? r.profile}`
      : "Mantener perfil actual"
    : r.decision === "change"
      ? r.profile
        ? `Cambiar a ${profileShort[r.profile] ?? r.profile}`
        : "Cambiar de perfil"
      : "No evaluable";

function formatSourceLabel(source: Source, duplicated: boolean) {
  const parts = [
    loadLabel(source.load_name),
    source.profile ? (profileShort[source.profile] ?? source.profile) : null,
    Number.isFinite(source.requests)
      ? `${number(source.requests, 0)} ${plural(source.requests, "petición", "peticiones")}`
      : null,
  ].filter(Boolean);
  const base = parts.join(" · ") || source.run_id.slice(0, 8);
  if (!duplicated) return base;
  const parsed = new Date(source.started_at);
  const suffix = Number.isNaN(parsed.getTime())
    ? source.run_id.slice(0, 8)
    : parsed.toLocaleDateString("es", {
        day: "2-digit",
        month: "short",
      });
  return `${base} (${suffix})`;
}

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
  const canApply =
    !shown &&
    !!control.experimentId &&
    !!r.profile &&
    control.effective === input.current_profile;
  const viewKey = shown ? `status:${shown}` : canApply ? "confirm" : "hint";
  return (
    <PresenceSwap viewKey={viewKey} direction={shown ? 1 : -1} axis="y">
      {shown ? (
        <ChangeStatus key={shown} id={shown} />
      ) : canApply ? (
        <ConfirmChange
          experimentId={control.experimentId!}
          current={control.effective!}
          target={r.profile!}
          profiles={control.profiles}
          scenarioId={scenario.id}
          onAccepted={setFollowed}
        />
      ) : (
        <p className="muted">
          Para aplicar este cambio en vivo, inicia un experimento con{" "}
          {profileShort[input.current_profile] ?? input.current_profile}.
        </p>
      )}
    </PresenceSwap>
  );
}

function Result({
  scenario,
  control,
  saved = false,
  matchesForm = true,
}: {
  scenario: Scenario;
  control: Control;
  saved?: boolean;
  matchesForm?: boolean;
}) {
  const { recommendation: r, input, assumptions } = scenario;
  const change =
    input.load_factor === 1 || input.change_seconds === 0
      ? "Sin cambio de intensidad"
      : `${input.load_factor > 1 ? "+" : ""}${number((input.load_factor - 1) * 100, 0)} % entre ${number(input.change_start_s, 0)} y ${number(input.change_start_s + input.change_seconds, 0)} s`;

  const comparisonBars = scenario.profiles.flatMap((p) => {
    const shortName =
      p.profile === "serial"
        ? "Serial"
        : p.profile === "concurrent"
          ? "Conc."
          : (profileShort[p.profile] ?? p.profile);
    const singleName =
      p.profile === "serial"
        ? "Serial (1)"
        : p.profile === "concurrent"
          ? "Concurrente (4)"
          : (profileShort[p.profile] ?? p.profile);
    return p.windows
      .filter(
        (w) =>
          w.evaluable &&
          w.predicted &&
          Number.isFinite(w.predicted.p95_ttft_ms),
      )
      .map((w) => ({
        key: `${p.profile}-${w.index}`,
        label: `${profileShort[p.profile] ?? p.profile} · Ventana ${w.index + 1}`,
        axisLabel:
          p.windows.length > 1 ? `${shortName} V${w.index + 1}` : singleName,
        value: Math.round((w.predicted!.p95_ttft_ms / 1000) * 100) / 100,
      }));
  });
  const bestBar = comparisonBars.reduce<(typeof comparisonBars)[number] | null>(
    (best, item) => (!best || item.value < best.value ? item : best),
    null,
  );

  const bannerTone =
    r.decision === "change"
      ? "change"
      : r.decision === "not_evaluable"
        ? "warning"
        : "neutral";

  const baseLoad = loadLabel(scenario.source.load_name);
  const baseProfile =
    profileShort[scenario.source.profile] ?? scenario.source.profile;

  return (
    <section className="subsection" aria-label="Resultado del escenario">
      <div className="recommendation-banner" data-tone={bannerTone}>
        <div className="subsection-header">
          <div className="banner-title">
            {saved && (
              <span className="banner-eyebrow">Escenario guardado</span>
            )}
            <h3>{decision(r)}</h3>
          </div>
          <Badge tone={scenario.current ? "success" : "warning"}>
            {scenario.current ? "Vigente" : "Caducado"}
          </Badge>
        </div>
        {saved && !matchesForm && (
          <p className="muted">
            Mostrando el escenario guardado de {baseLoad}. Pulsa «Calcular
            escenario» para evaluar los parámetros actuales del formulario.
          </p>
        )}
        {!scenario.current && (
          <p role="alert" className="form-error">
            Calculado con otra versión de la referencia. Vuelve a calcularlo.
          </p>
        )}
        {(r.reasons.length > 0 ||
          r.limitations.includes("no_profile_meets_slo")) && (
          <ul className="reasons">
            {r.reasons.map((code) => (
              <li key={code}>{explain(scenario, code)}</li>
            ))}
            {r.limitations.includes("no_profile_meets_slo") && (
              <li>
                Ningún perfil baja del objetivo de{" "}
                {number(assumptions.slo_p95_ttft_ms, 0)} ms; el gemelo compara
                cuál ofrece menor latencia.
              </li>
            )}
          </ul>
        )}
        {r.decision === "change" && scenario.current && (
          <Apply key={scenario.id} scenario={scenario} control={control} />
        )}
      </div>

      <Details
        compact
        items={[
          [
            "Carga base",
            [baseLoad, baseProfile].filter(Boolean).join(" · ") || "—",
          ],
          ["Variación aplicada", change],
          [
            "Horizonte",
            `${number(input.horizon_seconds, 0)} s · ventanas de ${number(assumptions.window_seconds, 0)} s · cola vacía`,
          ],
          ["Calculado", date(scenario.created_at)],
        ]}
      />

      {comparisonBars.length >= 2 && (
        <div className="chart-box">
          <h4>Comparativa de latencia inicial prevista (P95 de TTFT)</h4>
          <BarChart
            label="Comparativa de P95 de TTFT previsto entre perfiles"
            period={
              bestBar
                ? `${bestBar.label} · objetivo ${number(assumptions.slo_p95_ttft_ms, 0)} ms (${seconds(assumptions.slo_p95_ttft_ms)})`
                : `Objetivo de servicio: ${number(assumptions.slo_p95_ttft_ms, 0)} ms (${seconds(assumptions.slo_p95_ttft_ms)}) · menor es mejor`
            }
            unit="s"
            averageLabel="Menor P95 previsto"
            valueLabel="P95 previsto"
            categoryLabel="Perfil"
            showAverage={false}
            summaryValue={bestBar?.value}
            height={176}
            formatValue={(v) => number(v, 2)}
            data={comparisonBars}
          />
        </div>
      )}

      <DataTable
        label="Estimación por perfil"
        rowKey="key"
        emptyMessage="Sin perfiles evaluados."
        rows={scenario.profiles.flatMap((p) =>
          p.windows.map((w) => {
            const reasonTitle =
              (w.reason ? (abstentions[w.reason] ?? w.reason) : null) ??
              "No evaluable";
            const outsideText = (w.outside ?? [])
              .filter(Boolean)
              .map((k) => features[k] ?? k)
              .join(", ");
            const observedParts = w.observed
              ? [
                  seconds(w.observed.p95_ttft_ms),
                  w.relative_errors?.p95_ttft_ms != null
                    ? percent(w.relative_errors.p95_ttft_ms)
                    : null,
                ].filter((part): part is string => !!part && part !== "—")
              : [];
            return {
              key: `${p.profile}-${w.index}`,
              profile: profileShort[p.profile] ?? p.profile,
              window: w.index + 1,
              samples: w.sample_count,
              p95: w.predicted?.p95_ttft_ms ?? null,
              margin:
                w.predicted &&
                Number.isFinite(w.predicted.p95_ttft_ms) &&
                Number.isFinite(assumptions.slo_p95_ttft_ms)
                  ? w.predicted.p95_ttft_ms - assumptions.slo_p95_ttft_ms
                  : null,
              throughput: w.predicted?.completed_requests_per_second ?? null,
              observed: observedParts.join(" · ") || "—",
              evaluable: w.evaluable,
              stateTitle: w.evaluable ? "Evaluable" : reasonTitle,
              stateDetail: !w.evaluable ? outsideText : "",
              state: w.evaluable
                ? "Evaluable"
                : outsideText
                  ? `${reasonTitle}: ${outsideText}`
                  : reasonTitle,
            };
          }),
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
            label: `Exceso sobre ${number(assumptions.slo_p95_ttft_ms, 0)} ms`,
            numeric: true,
            render: (v) => seconds(v as number | null),
          },
          {
            key: "throughput",
            label: "Completadas/s",
            numeric: true,
            render: (v) => number(v, 2),
          },
          {
            key: "observed",
            label: "Observado · error",
            sortable: false,
            render: (v) => (
              <span className="cell-nowrap tabular-nums">{String(v)}</span>
            ),
          },
          {
            key: "state",
            label: "Estado",
            sortable: false,
            render: (_, row) =>
              row.evaluable ? (
                <span className="cell-nowrap">Evaluable</span>
              ) : (
                <span className="cell-stack cell-reason">
                  <span>{row.stateTitle}</span>
                  {row.stateDetail && <small>{row.stateDetail}</small>}
                </span>
              ),
          },
        ]}
      />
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
  const [justCalculatedId, setJustCalculatedId] = useState<string | null>(null);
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

  const sourceOptions = useMemo(() => {
    const items = sources.data ?? [];
    const counts = new Map<string, number>();
    for (const s of items) {
      const k = `${s.load_name ?? ""}|${s.profile}|${s.requests}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return items.map((s) => {
      const k = `${s.load_name ?? ""}|${s.profile}|${s.requests}`;
      return {
        value: s.run_id,
        label: formatSourceLabel(s, (counts.get(k) ?? 0) > 1),
      };
    });
  }, [sources.data]);

  const set = (key: keyof typeof form, value: string) =>
    setForm((old) => {
      if (key === "source_run_id" || key === "current_profile") {
        return { ...old, [key]: value };
      }
      const parsed = Number(value);
      return { ...old, [key]: Number.isFinite(parsed) ? parsed : 0 };
    });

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
      setJustCalculatedId(body.id);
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
  const shownIsSaved = !!shown && shown.id !== justCalculatedId;
  const formMatchesShown =
    !!shown &&
    shown.input.source_run_id === form.source_run_id &&
    shown.input.current_profile === form.current_profile &&
    shown.input.horizon_seconds === form.horizon_seconds &&
    shown.input.change_start_s === form.change_start_s &&
    shown.input.change_seconds === form.change_seconds &&
    Math.round((shown.input.load_factor - 1) * 100) === form.change_percent;

  return (
    <Panel title="Simulador de escenarios" label="Escenarios y recomendación">
      <p className="muted">
        Elige un patrón de tráfico ya medido, simula un aumento o reducción de
        llegadas y compara cómo responderían Serial (1 secuencia) y Concurrente
        (4 secuencias) antes de tocar el motor.
      </p>
      {sources.data && !sources.data.length && (
        <p className="muted">
          Todavía no hay cargas registradas suficientes para simular escenarios.
        </p>
      )}
      <form
        className="scenario-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (form.source_run_id && !busy) void calculate();
        }}
      >
        <div className="field-wide">
          <Select
            label="Carga registrada"
            value={form.source_run_id || undefined}
            placeholder={
              sources.data && !sources.data.length
                ? "Sin cargas disponibles"
                : undefined
            }
            disabled={!!sources.data && !sources.data.length}
            onValueChange={(value) => set("source_run_id", value)}
            options={sourceOptions}
          />
        </div>
        <Select
          label="Perfil actual"
          value={form.current_profile}
          onValueChange={(value) => set("current_profile", value)}
          options={[
            { value: "serial", label: "Serial · 1 secuencia" },
            { value: "concurrent", label: "Concurrente · 4 secuencias" },
          ]}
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
        <Input
          label="Cambio de llegadas (%)"
          type="number"
          inputMode="decimal"
          min={-50}
          max={100}
          step={5}
          enterKeyHint="next"
          value={form.change_percent}
          onChange={(e) => set("change_percent", e.target.value)}
        />
        <Input
          label="Inicio del cambio (s)"
          type="number"
          inputMode="numeric"
          min={0}
          step={60}
          enterKeyHint="next"
          value={form.change_start_s}
          onChange={(e) => set("change_start_s", e.target.value)}
        />
        <Input
          label="Duración del cambio (s)"
          type="number"
          inputMode="numeric"
          min={0}
          step={60}
          enterKeyHint="go"
          value={form.change_seconds}
          onChange={(e) => set("change_seconds", e.target.value)}
        />
        <div className="scenario-submit">
          <Button
            type="submit"
            className="wide"
            loading={busy}
            disabled={!form.source_run_id}
          >
            Calcular escenario
          </Button>
        </div>
      </form>
      {(error || sources.error) && (
        <p role="alert" className="form-error">
          {error || sources.error}
        </p>
      )}
      {requestedScenario && !shown && !requested.error ? (
        <div
          className="stack"
          role="status"
          aria-label="Cargando escenario"
          aria-busy="true"
        >
          <SkeletonBlock width="100%" height={132} index={0} />
          <SkeletonTable rows={2} columns={5} minHeight={160} />
        </div>
      ) : (
        <CollapsePresence open={!!shown}>
          {shown && (
            <Result
              scenario={shown}
              control={control}
              saved={shownIsSaved}
              matchesForm={formMatchesShown}
            />
          )}
        </CollapsePresence>
      )}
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
                    onClick={() => {
                      setSelected(s);
                      setJustCalculatedId(null);
                    }}
                  >
                    {date(s.created_at)}
                  </button>
                ),
              },
              {
                key: "source",
                label: "Carga",
                sortable: false,
                render: (_, s) => loadLabel(s.source.load_name),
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
