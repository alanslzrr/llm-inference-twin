"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import {
  date,
  number,
  useRead,
  useContextLink,
  type Experiment,
  type Windows,
  type WindowResult,
  type Page,
  type RequestEvent,
} from "../lib/observation";
import { label, states } from "../lib/labels";
import { Details, Panel } from "./page";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { DataTable } from "./ui/data-table";
import { Input } from "./ui/input";
import { Select } from "./ui/select";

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
        min="0"
        step="any"
        defaultValue={search.get("from_s") ?? "0"}
      />
      <Input
        key={`to${search.get("to_s")}`}
        label="Hasta (s)"
        name="to_s"
        type="number"
        min="0"
        step="any"
        defaultValue={search.get("to_s") ?? ""}
      />
      <Button variant="secondary" type="submit">
        Aplicar intervalo
      </Button>
    </form>
  );
}

/** Observed P95 per window against the 800 ms objective. */
function P95Chart({ windows }: { windows: WindowResult[] }) {
  const max = Math.max(
    SLO_MS,
    ...windows.map((w) => w.observed_p95_ttft_ms ?? 0),
  );
  return (
    <figure className="bars">
      <figcaption>P95 de TTFT por ventana · objetivo {SLO_MS} ms</figcaption>
      {windows.map((w) => {
        const value = w.observed_p95_ttft_ms;
        return (
          <div className="bar-row" key={w.index}>
            <span>{range(w)} s</span>
            <div className="bar-track">
              <span
                className="bar"
                data-over={(value ?? 0) > SLO_MS || undefined}
                style={{ width: `${((value ?? 0) / max) * 100}%` }}
              />
              <span
                className="bar-goal"
                style={{ left: `${(SLO_MS / max) * 100}%` }}
              />
            </div>
            <strong>{value === null ? "—" : `${number(value, 0)} ms`}</strong>
          </div>
        );
      })}
    </figure>
  );
}

export function Results({
  id,
  requests = false,
}: {
  id: string;
  requests?: boolean;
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
  const summary = useRead<Experiment>(`/api/experiments/${id}`).data;
  const valid = summary?.result?.valid_replay;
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
      {summary && (
        <Details
          compact
          items={[
            ["Ejecución", <code key="id">{id.slice(0, 8)}</code>],
            ["Estado", label(states, summary.state)],
            [
              "Perfil y ritmo",
              `${String(summary.input.profile)} · ×${String(summary.input.speed_multiplier)}`,
            ],
            ["Registros", number(summary.resolved, 0)],
            ["Guardado", date(summary.updated_at)],
          ]}
        />
      )}
      <IntervalFilter />
      {error && (
        <p role="alert" className="form-error">
          No se pudo actualizar: {error}
        </p>
      )}
      {!data ? (
        <p className="muted">Cargando ventanas…</p>
      ) : !data.ready ? (
        <p className="muted">{data.reason}</p>
      ) : !data.items.length ? (
        <p className="muted">No hay ventanas en este intervalo.</p>
      ) : (
        <>
          <P95Chart windows={data.items} />
          <DataTable
            label="Ventanas medidas"
            rowKey="index"
            rows={data.items}
            columns={[
              {
                key: "start_offset_s",
                label: "Ventana (s)",
                numeric: false,
                render: (_, w) => range(w),
              },
              {
                key: "evaluable",
                label: "Estado",
                render: (_, w) => (
                  <span className="cell-stack">
                    <span>
                      {w.status === "final" ? "Final" : "Provisional"} ·{" "}
                      {w.evaluable ? "Evaluable" : "No evaluable"}
                    </span>
                    {!!w.reasons.length && (
                      <small>
                        {w.reasons.map((r) => reasons[r] ?? r).join(", ")}
                      </small>
                    )}
                  </span>
                ),
              },
              {
                key: "observed_p95_ttft_ms",
                label: "P95 observado (ms)",
                numeric: true,
                render: (v) => number(v),
              },
              {
                key: "p95_ttft_ms",
                label: "P95 cerrado (ms)",
                numeric: true,
                render: (v) => number(v),
              },
              {
                key: "completed_requests_per_second",
                label: "Completadas/s",
                numeric: true,
                render: (v) => number(v),
              },
              {
                key: "output_tokens_per_second",
                label: "Tokens/s",
                numeric: true,
                render: (v) => number(v),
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
        <p className="muted">Cargando peticiones…</p>
      ) : (
        <DataTable
          label="Peticiones medidas"
          rowKey="source_row"
          rows={data.items}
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
              label: "TTFT (ms)",
              numeric: true,
              sortable: false,
              render: (v) => number(v),
            },
            {
              key: "emission_delay_ms",
              label: "Retraso de envío (ms)",
              numeric: true,
              sortable: false,
              render: (v) => number(v),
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
