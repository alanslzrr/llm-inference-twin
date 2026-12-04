"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import {
  date,
  experimentLoadName,
  number,
  seconds,
  useRead,
  useContextLink,
  type Experiment,
  type Windows,
  type WindowResult,
  type Page,
  type RequestEvent,
} from "../lib/observation";
import {
  explainDiagnostics,
  label,
  loadLabel,
  plural,
  profileShort,
  states,
  type ExperimentDiagnostics,
} from "../lib/labels";
import { Details, Panel } from "./page";
import { Alert } from "./ui/alert";
import { Badge } from "./ui/badge";
import { BarChart } from "./ui/bar-chart";
import { Button } from "./ui/button";
import { DataTable } from "./ui/data-table";
import { Input } from "./ui/input";
import { LineChart } from "./ui/line-chart";
import { Select } from "./ui/select";
import { SkeletonBlock, SkeletonDetails, SkeletonTable } from "./ui/skeleton";

const SLO_MS = 800;
const reasons: Record<string, string> = {
  invalid_replay: "replay inválido",
  window_open_or_pending: "ventana abierta",
  insufficient_sample: "menos de 100 envíos",
  missing_first_output: "falta primera salida",
  failed_or_censored_requests: "peticiones fallidas",
  empty_cohort: "sin envíos",
  cut_by_pause: "cortada por un cambio de perfil",
};
const range = (w: WindowResult) =>
  `${number(w.start_offset_s, 0)}–${number(w.end_offset_s, 0)}`;

/** Narrows the windows and requests to an offset range kept in the URL. */
export function IntervalFilter() {
  const search = useSearchParams();
  return (
    <form
      className="filters"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const query = new URLSearchParams(window.location.search);
        for (const key of ["from_s", "to_s"]) {
          const value = String(form.get(key) ?? "");
          if (value) query.set(key, value);
          else query.delete(key);
        }
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}?${query}`,
        );
      }}
    >
      <Input
        key={`from${search.get("from_s")}`}
        label="Desde (s)"
        name="from_s"
        type="number"
        inputMode="decimal"
        min="0"
        step="any"
        enterKeyHint="next"
        defaultValue={search.get("from_s") ?? "0"}
      />
      <Input
        key={`to${search.get("to_s")}`}
        label="Hasta (s)"
        name="to_s"
        type="number"
        inputMode="decimal"
        min="0"
        step="any"
        enterKeyHint="search"
        defaultValue={search.get("to_s") ?? ""}
      />
      <Button variant="secondary" type="submit">
        Aplicar intervalo
      </Button>
    </form>
  );
}

/** Observed P95 per window and request-level TTFT evolution against the 800 ms objective. */
function ResultCharts({
  id,
  interval,
  windows,
}: {
  id: string;
  interval: string;
  windows: WindowResult[];
}) {
  const params = new URLSearchParams(interval);
  params.set("state", "completed");
  params.set("limit", "200");
  const completed = useRead<Page<RequestEvent>>(
    `/api/experiments/${id}/requests?${params}`,
    0,
  );
  const points = [...(completed.data?.items ?? [])]
    .filter((e) => typeof e.ttft_ms === "number" && Number.isFinite(e.ttft_ms))
    .sort((a, b) => a.source_row - b.source_row);
  const windowBars = windows
    .filter(
      (w) =>
        typeof w.observed_p95_ttft_ms === "number" &&
        Number.isFinite(w.observed_p95_ttft_ms),
    )
    .map((w) => {
      const cut = w.reasons.includes("cut_by_pause");
      const sampleText = `${number(w.sample_count, 0)} ${plural(w.sample_count, "envío", "envíos")}`;
      const note = cut
        ? ` · cortada (${sampleText})`
        : w.sample_count < 100
          ? ` · ${sampleText}`
          : "";
      return {
        key: String(w.index),
        label: `Ventana ${w.index + 1} (${range(w)} s${note})`,
        axisLabel: `V${w.index + 1} · ${range(w)} s`,
        value: Math.round((w.observed_p95_ttft_ms ?? 0) / 10) / 100,
        cut,
        samples: w.sample_count,
      };
    });
  const primaryBars = windowBars.filter((b) => !b.cut && b.samples >= 100);
  const summaryPool = primaryBars.length ? primaryBars : windowBars;
  const peakBar = summaryPool.reduce<(typeof windowBars)[number] | null>(
    (best, item) => (!best || item.value > best.value ? item : best),
    null,
  );
  const step = Math.max(1, Math.ceil(points.length / 6));
  return (
    <div className="chart-grid">
      <div className="chart-box">
        <h3>Latencia inicial (TTFT) por petición</h3>
        <LineChart
          label="Evolución de TTFT por petición completada frente al objetivo de 800 ms"
          height={216}
          unit="s"
          categoryLabel="Petición"
          emptyLabel="Sin peticiones completadas en este intervalo"
          formatValue={(v) => number(v, 2)}
          formatTick={(v) => `${number(v, 1)} s`}
          data={points.map((e, i) => {
            const offsetS =
              typeof e.scheduled_offset_ns === "number" &&
              Number.isFinite(e.scheduled_offset_ns)
                ? e.scheduled_offset_ns / 1e9
                : null;
            return {
              key: String(e.source_row),
              label:
                offsetS !== null
                  ? `Petición ${i + 1} (${number(offsetS, 0)} s)`
                  : `Petición ${i + 1}`,
              axisLabel:
                i === 0 || i === points.length - 1 || i % step === 0
                  ? offsetS !== null
                    ? `${number(offsetS, 0)} s`
                    : `#${i + 1}`
                  : undefined,
              values: {
                ttft: Math.round(((e.ttft_ms ?? 0) / 1000) * 100) / 100,
                goal: SLO_MS / 1000,
              },
            };
          })}
          series={[
            {
              key: "ttft",
              label: "TTFT medido",
              color: "var(--series-1)",
              area: true,
            },
            {
              key: "goal",
              label: "Objetivo (0,8 s)",
              color: "var(--danger)",
              dashed: true,
              area: false,
            },
          ]}
        />
      </div>
      <div className="chart-box">
        <h3>P95 de TTFT observado por ventana</h3>
        <BarChart
          label="P95 de TTFT observado por ventana"
          period={
            peakBar
              ? `${peakBar.label} · objetivo 0,8 s`
              : `Objetivo de servicio: ${SLO_MS} ms (0,8 s)`
          }
          unit="s"
          averageLabel={
            windowBars.length <= 1 ? "P95 observado" : "Peor P95 observado"
          }
          valueLabel="P95 observado"
          categoryLabel="Ventana"
          showAverage={false}
          summaryValue={peakBar?.value}
          height={180}
          formatValue={(v) => number(v, 2)}
          data={windowBars}
        />
      </div>
    </div>
  );
}

export function Results({
  id,
  requests = false,
  showDiagnostic = true,
}: {
  id: string;
  requests?: boolean;
  showDiagnostic?: boolean;
}) {
  const query = useSearchParams();
  const link = useContextLink();
  const interval = new URLSearchParams();
  for (const key of ["from_s", "to_s"]) {
    const value = query.get(key);
    if (value) interval.set(key, value);
  }
  const { data, error } = useRead<Windows>(
    `/api/experiments/${id}/windows?${interval}`,
  );
  const summaryRead = useRead<Experiment>(`/api/experiments/${id}`);
  const summary = summaryRead.data;
  const valid = summary?.result?.valid_replay;
  const diagnostic = summary
    ? explainDiagnostics(
        summary.diagnostics as ExperimentDiagnostics | null | undefined,
        summary.state,
      )
    : null;
  const stateCounts = (
    summary?.result as { states?: Record<string, number> } | null | undefined
  )?.states;
  return (
    <Panel
      title="Resultados"
      label="Resultados medidos"
      meta={
        summary?.result && (
          <Badge tone={valid ? "success" : "warning"}>
            {valid ? "Replay verificado" : "Replay parcial"}
          </Badge>
        )
      }
    >
      {summary ? (
        <Details
          compact
          items={[
            ["Carga", loadLabel(experimentLoadName(summary))],
            ["Estado", label(states, summary.state)],
            [
              "Perfil y ritmo",
              [
                summary.input?.profile
                  ? (profileShort[String(summary.input.profile)] ??
                    String(summary.input.profile))
                  : null,
                typeof summary.input?.speed_multiplier === "number" &&
                Number.isFinite(summary.input.speed_multiplier)
                  ? `×${number(summary.input.speed_multiplier, 2)}`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ") || "—",
            ],
            [
              "Registros",
              stateCounts
                ? `${number(stateCounts.completed ?? 0, 0)} ${plural(stateCounts.completed ?? 0, "completada", "completadas")} · ${number(summary.resolved, 0)} ${plural(summary.resolved, "total", "totales")}`
                : number(summary.resolved, 0),
            ],
            ["Guardado", date(summary.updated_at)],
          ]}
        />
      ) : (
        !summaryRead.error && <SkeletonDetails rows={5} compact />
      )}
      {showDiagnostic && diagnostic && (
        <Alert tone="warning" title="Motivo del replay parcial" open>
          {diagnostic}
        </Alert>
      )}
      <IntervalFilter />
      {error && (
        <p role="alert" className="form-error">
          No se pudo actualizar: {error}
        </p>
      )}
      {!data ? (
        error ? null : (
          <div
            className="stack"
            role="status"
            aria-label="Cargando ventanas"
            aria-busy="true"
          >
            <div className="chart-grid" aria-hidden="true">
              <div className="chart-box">
                <SkeletonBlock width="58%" height="1.125rem" index={0} />
                <SkeletonBlock width="100%" height={240} index={1} />
              </div>
              <div className="chart-box">
                <SkeletonBlock width="62%" height="1.125rem" index={1} />
                <SkeletonBlock width="100%" height={240} index={2} />
              </div>
            </div>
            <SkeletonTable rows={3} columns={6} />
          </div>
        )
      ) : !data.ready ? (
        <p className="muted">
          {data.reason || "Los resultados todavía no están disponibles."}
        </p>
      ) : !data.items.length ? (
        <p className="muted">No hay ventanas en este intervalo.</p>
      ) : (
        <>
          <ResultCharts
            id={id}
            interval={interval.toString()}
            windows={data.items}
          />
          <DataTable
            label="Ventanas medidas"
            rowKey="index"
            rows={data.items}
            columns={[
              {
                key: "start_offset_s",
                label: "Ventana (s)",
                numeric: false,
                render: (_, w) => (
                  <span className="tabular-nums">{range(w)}</span>
                ),
              },
              {
                key: "evaluable",
                label: "Estado",
                render: (_, w) => {
                  const reasonList = (w.reasons ?? [])
                    .filter(Boolean)
                    .map((r) => reasons[r] ?? r)
                    .join(", ");
                  return (
                    <span className="cell-stack">
                      <span>
                        {w.status === "final" ? "Final" : "Provisional"} ·{" "}
                        {w.evaluable ? "Evaluable" : "No evaluable"}
                      </span>
                      {reasonList && <small>{reasonList}</small>}
                    </span>
                  );
                },
              },
              {
                key: "observed_p95_ttft_ms",
                label: "P95 observado",
                numeric: true,
                render: (v) => seconds(v as number | null),
              },
              {
                key: "p95_ttft_ms",
                label: "P95 cerrado",
                numeric: true,
                render: (v) => seconds(v as number | null),
              },
              {
                key: "completed_requests_per_second",
                label: "Completadas/s",
                numeric: true,
                render: (v) => number(v, 2),
              },
              {
                key: "output_tokens_per_second",
                label: "Tokens/s",
                numeric: true,
                render: (v) => number(v, 2),
              },
              {
                key: "sample_count",
                label: "Envíos",
                numeric: true,
              },
              {
                key: "failures",
                label: "Fallos",
                numeric: true,
              },
            ]}
          />
        </>
      )}
      <div className="links">
        <Link href={link("/experimentos", id)}>Ver ejecución</Link>
        <Link href={link("/actividad", id)}>Ver actividad</Link>
      </div>
      {requests && (
        <Requests
          key={`${id}:${interval}`}
          id={id}
          interval={interval.toString()}
        />
      )}
    </Panel>
  );
}

const requestStates: Record<string, string> = {
  completed: "Completada",
  not_sent: "No enviada",
  incomplete: "Incompleta",
  failed: "Fallida",
  timeout: "Sin respuesta a tiempo",
  cancelled: "Cancelada",
};

function Requests({ id, interval }: { id: string; interval: string }) {
  const [state, setState] = useState("all");
  const [cursor, setCursor] = useState<string | null>(null);
  const [previous, setPrevious] = useState<(string | null)[]>([]);
  const [row, setRow] = useState<number | null>(null);
  const params = new URLSearchParams(interval);
  params.set("limit", "20");
  if (state !== "all") params.set("state", state);
  if (cursor) params.set("cursor", cursor);
  const { data, error } = useRead<Page<RequestEvent>>(
    `/api/experiments/${id}/requests?${params}`,
  );
  const detail = useRead<RequestEvent>(
    row !== null ? `/api/experiments/${id}/requests/${row}` : null,
    0,
  );
  const page = (next: string | null, back: boolean) => {
    setPrevious((p) => (back ? p.slice(0, -1) : [...p, cursor]));
    setCursor(next);
    setRow(null);
  };
  return (
    <section className="subsection" aria-labelledby="requests-title">
      <div className="subsection-header">
        <h3 id="requests-title">Peticiones</h3>
        <Select
          label="Estado de petición"
          value={state}
          onValueChange={(value) => {
            setState(value);
            setCursor(null);
            setPrevious([]);
            setRow(null);
          }}
          options={[
            { value: "all", label: "Todas" },
            ...Object.entries(requestStates).map(([value, name]) => ({
              value,
              label: name,
            })),
          ]}
        />
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {!data ? (
        error ? null : (
          <SkeletonTable
            label="Cargando peticiones"
            rows={6}
            columns={4}
            minHeight={380}
          />
        )
      ) : (
        <DataTable
          label="Peticiones medidas"
          rowKey="source_row"
          rows={data.items}
          maxHeight={380}
          emptyMessage="No hay peticiones que coincidan."
          columns={[
            {
              key: "source_row",
              label: "Fila",
              sortable: false,
              render: (_, event) => (
                <button
                  type="button"
                  className="row-link"
                  aria-label={`Petición ${event.source_row}`}
                  aria-expanded={row === event.source_row}
                  onClick={() =>
                    setRow(row === event.source_row ? null : event.source_row)
                  }
                >
                  {event.source_row}
                </button>
              ),
            },
            {
              key: "state",
              label: "Estado",
              sortable: false,
              render: (v) => label(requestStates, String(v)),
            },
            {
              key: "ttft_ms",
              label: "TTFT",
              numeric: true,
              sortable: false,
              render: (v) => seconds(v as number | null),
            },
            {
              key: "emission_delay_ms",
              label: "Retraso de envío (ms)",
              numeric: true,
              sortable: false,
              render: (v) => number(v, 1),
            },
          ]}
        />
      )}
      <div className="pager">
        <Button
          variant="secondary"
          size="sm"
          disabled={!previous.length}
          onClick={() => page(previous.at(-1) ?? null, true)}
        >
          Anterior
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={!data?.next_cursor}
          onClick={() => page(data!.next_cursor, false)}
        >
          Siguiente
        </Button>
      </div>
      {row !== null && (
        <section className="record" aria-label={`Detalle de petición ${row}`}>
          <h4>Petición {row}</h4>
          {detail.error && <p role="alert">{detail.error}</p>}
          <pre tabIndex={0}>
            {detail.data ? JSON.stringify(detail.data, null, 2) : "Cargando…"}
          </pre>
        </section>
      )}
    </section>
  );
}
