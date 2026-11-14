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
  type Page,
  type RequestEvent,
} from "../lib/observation";

const reasons: Record<string, string> = {
  invalid_replay: "Replay inválido",
  window_open_or_pending: "Ventana abierta o pendientes",
  insufficient_sample: "Muestra insuficiente (mínimo 100)",
  missing_first_output: "Falta primera salida",
  failed_or_censored_requests: "Peticiones fallidas o censuradas",
  empty_cohort: "Sin envíos",
};
export function IntervalFilter() {
  const search = useSearchParams();
  return (
    <form
      className="observation-filters"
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
      <label>
        Desde (s)
        <input
          key={`from${search.get("from_s")}`}
          name="from_s"
          type="number"
          min="0"
          step="any"
          defaultValue={search.get("from_s") ?? "0"}
        />
      </label>
      <label>
        Hasta (s)
        <input
          key={`to${search.get("to_s")}`}
          name="to_s"
          type="number"
          min="0"
          step="any"
          defaultValue={search.get("to_s") ?? ""}
          placeholder="Sin límite"
        />
      </label>
      <button className="button secondary">Aplicar intervalo</button>
    </form>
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
  const summary = useRead<Experiment>(`/api/experiments/${id}`);
  const max = Math.max(
    800,
    ...(data?.items.map((w) => w.observed_p95_ttft_ms ?? 0) ?? []),
  );
  return (
    <section
      className="panel observation-panel"
      aria-label="Resultados históricos"
    >
      <div className="panel-heading">
        <div>
          <h2>Resultados observados</h2>
          <p>
            Historial del experimento <code>{id}</code>
          </p>
        </div>
        <span className="badge neutral">Mediciones · sin predicción</span>
      </div>
      <IntervalFilter />
      <p className="muted">
        El intervalo selecciona ventanas originales que se solapan; no vuelve a
        calcular sus agregados. Peticiones por instante de envío (planificado si
        no se envió).
      </p>
      {(error || summary.error) && (
        <p role="alert">
          No se pudo actualizar: {error || summary.error}. Se conserva la última
          lectura histórica.
        </p>
      )}
      {summary.data && (
        <p>
          Guardado: {date(summary.data.updated_at)} · estado{" "}
          {summary.data.state} · perfil {String(summary.data.input.profile)} ·
          ritmo ×{String(summary.data.input.speed_multiplier)} ·{" "}
          {summary.data.resolved} registros.{" "}
          {summary.data.result?.valid_replay
            ? "Replay verificado; suficiencia por ventana."
            : "Resultado parcial o inválido para calibrar."}
        </p>
      )}
      {!data ? (
        <p>Consultando resultados…</p>
      ) : !data.ready ? (
        <p>{data.reason}</p>
      ) : (
        <>
          {!data.items.length && <p>No hay ventanas en este intervalo.</p>}
          {!!data.items.length && (
            <>
              <figure className="window-chart">
                <figcaption>
                  P95 observado de TTFT por ventana (ms). Referencia inicial:
                  800 ms; no implica cumplimiento validado.
                </figcaption>
                {data.items.map((w) => (
                  <div className="chart-row" key={w.index}>
                    <span>
                      {w.start_offset_s}–{w.end_offset_s} s
                    </span>
                    <div className="chart-track">
                      <span
                        className="chart-goal"
                        style={{ left: `${(800 / max) * 100}%` }}
                      />
                      <span
                        className="chart-bar"
                        style={{
                          width: `${((w.observed_p95_ttft_ms ?? 0) / max) * 100}%`,
                        }}
                      />
                    </div>
                    <strong>{number(w.observed_p95_ttft_ms)} ms</strong>
                  </div>
                ))}
              </figure>
              <div
                className="table-scroll"
                tabIndex={0}
                role="region"
                aria-label="Ventanas medidas"
              >
                <table>
                  <caption>
                    Fuente: resumen persistido del replay · ventanas de{" "}
                    {data.items[0].end_offset_s - data.items[0].start_offset_s}{" "}
                    s
                  </caption>
                  <thead>
                    <tr>
                      <th>Ventana (s)</th>
                      <th>Calidad</th>
                      <th>P95 observado (ms)</th>
                      <th>P95 cerrado (ms)</th>
                      <th>Completadas/s</th>
                      <th>Tokens salida/s</th>
                      <th>Envíos / completadas</th>
                      <th>Fallos / sin primera salida</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((w) => (
                      <tr key={w.index}>
                        <th>
                          {w.start_offset_s}–{w.end_offset_s}
                        </th>
                        <td>
                          {w.status === "final" ? "Final" : "Provisional"} ·{" "}
                          {w.evaluable ? "Evaluable" : "No evaluable"}
                          <small>
                            {w.reasons.map((r) => reasons[r] ?? r).join(" · ")}
                          </small>
                        </td>
                        <td>{number(w.observed_p95_ttft_ms)}</td>
                        <td>{number(w.p95_ttft_ms)}</td>
                        <td>{number(w.completed_requests_per_second)}</td>
                        <td>{number(w.output_tokens_per_second)}</td>
                        <td>
                          {w.sample_count} / {w.completion_count}
                        </td>
                        <td>
                          {w.failures} / {w.missing_first_output}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted">
                «—» significa sin valor disponible. Un P95 cerrado puede seguir
                siendo no evaluable por muestra insuficiente o replay inválido.
                Los fallos y las no enviadas se conservan en el detalle.
              </p>
            </>
          )}
        </>
      )}
      <div className="context-links">
        <Link href={link("/experimentos", id)}>Ver peticiones y ejecución</Link>
        <Link href={link("/actividad", id)}>Ver actividad de la ejecución</Link>
        <Link href={link("/gemelo", id)}>Consultar estado del gemelo</Link>
      </div>
      {requests && (
        <Requests
          key={`${id}:${interval}`}
          id={id}
          interval={interval.toString()}
        />
      )}
    </section>
  );
}
function Requests({ id, interval }: { id: string; interval: string }) {
  const [state, setState] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [previous, setPrevious] = useState<(string | null)[]>([]);
  const [row, setRow] = useState<number | null>(null);
  const params = new URLSearchParams(interval);
  params.set("limit", "20");
  if (state) params.set("state", state);
  if (cursor) params.set("cursor", cursor);
  const { data, error } = useRead<Page<RequestEvent>>(
    `/api/experiments/${id}/requests?${params}`,
  );
  const detail = useRead<RequestEvent>(
    row !== null ? `/api/experiments/${id}/requests/${row}` : null,
    0,
  );
  return (
    <div className="request-results">
      <h3>Peticiones originales</h3>
      <label>
        Estado de petición
        <select
          value={state}
          onChange={(e) => {
            setState(e.target.value);
            setCursor(null);
            setPrevious([]);
            setRow(null);
          }}
        >
          <option value="">Todos</option>
          {[
            "completed",
            "not_sent",
            "incomplete",
            "failed",
            "timeout",
            "cancelled",
          ].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      {error && <p role="alert">No se pudo leer la página: {error}</p>}
      {!data ? (
        <p>Consultando peticiones…</p>
      ) : !data.items.length ? (
        <p>No hay peticiones que coincidan.</p>
      ) : (
        <div
          className="table-scroll"
          tabIndex={0}
          role="region"
          aria-label="Peticiones medidas"
        >
          <table>
            <thead>
              <tr>
                <th>Fila de origen</th>
                <th>Estado</th>
                <th>TTFT (ms)</th>
                <th>Retraso de emisión (ms)</th>
                <th>Detalle</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((event) => (
                <tr key={event.source_row}>
                  <th>{event.source_row}</th>
                  <td>{event.state}</td>
                  <td>{number(event.ttft_ms)}</td>
                  <td>{number(event.emission_delay_ms)}</td>
                  <td>
                    <button
                      className="button secondary"
                      aria-expanded={row === event.source_row}
                      onClick={() =>
                        setRow(
                          row === event.source_row ? null : event.source_row,
                        )
                      }
                    >
                      Petición {event.source_row}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="context-links">
        <button
          className="button secondary"
          disabled={!previous.length}
          onClick={() => {
            setCursor(previous.at(-1) ?? null);
            setPrevious((p) => p.slice(0, -1));
            setRow(null);
          }}
        >
          Página anterior
        </button>
        <button
          className="button secondary"
          disabled={!data?.next_cursor}
          onClick={() => {
            setPrevious((p) => [...p, cursor]);
            setCursor(data!.next_cursor);
            setRow(null);
          }}
        >
          Página siguiente
        </button>
      </div>
      {row !== null && (
        <section
          className="request-detail"
          aria-label={`Detalle de petición ${row}`}
        >
          <h4>Petición {row} · registro original</h4>
          <p>
            Tiempos monotónicos en ns; TTFT y retraso en ms. Tokens solicitados
            y uso devuelto se conservan por separado.
          </p>
          {detail.error && <p role="alert">{detail.error}</p>}
          <pre tabIndex={0} aria-label="Contenido del registro">
            {detail.data
              ? JSON.stringify(detail.data, null, 2)
              : "Consultando registro…"}
          </pre>
        </section>
      )}
    </div>
  );
}
