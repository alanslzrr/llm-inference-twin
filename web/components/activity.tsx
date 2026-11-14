"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import type { components } from "../lib/api.generated";
import { useRead, useContextLink, date, type Page } from "../lib/observation";
type Activity = components["schemas"]["Activity"];
export function ActivityView() {
  const search = useSearchParams();
  return (
    <ActivityList
      key={search.get("id") ?? "all"}
      experimentId={search.get("id")}
    />
  );
}
function ActivityList({ experimentId }: { experimentId: string | null }) {
  const link = useContextLink();
  const [filters, setFilters] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [previous, setPrevious] = useState<(string | null)[]>([]);
  const params = new URLSearchParams(filters);
  params.set("limit", "20");
  if (experimentId) params.set("experiment_id", experimentId);
  if (cursor) params.set("cursor", cursor);
  const { data, error, refresh } = useRead<Page<Activity>>(
    `/api/activity?${params}`,
  );
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">TRAZABILIDAD</p>
          <h1>Actividad</h1>
          <p>Solicitudes, operador, fases y resultados conservados.</p>
        </div>
      </div>
      <section className="panel observation-panel">
        <h2>
          {experimentId ? "Actividad de la ejecución" : "Registro de actividad"}
        </h2>
        {experimentId && (
          <p>
            <code>{experimentId}</code> ·{" "}
            <Link href="/actividad">Ver todas las ejecuciones</Link>
          </p>
        )}
        <form
          className="observation-filters"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const q = new URLSearchParams();
            for (const key of ["action", "actor", "since", "until"]) {
              const value = String(form.get(key) ?? "");
              if (value)
                q.set(
                  key,
                  key === "since" || key === "until"
                    ? new Date(value).toISOString()
                    : value,
                );
            }
            setFilters(q.toString());
            setCursor(null);
            setPrevious([]);
          }}
        >
          <label>
            Acción
            <select name="action">
              <option value="">Todas</option>
              {[
                "load_prepared",
                "accepted",
                "phase",
                "stop_requested",
                "completed",
                "cancelled",
                "failed",
                "interrupted",
                "rejected",
                "profile_change_requested",
                "profile_change_phase",
                "profile_change_completed",
                "profile_change_cancelled",
                "profile_change_failed",
                "profile_change_interrupted",
              ].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            Operador
            <input name="actor" placeholder="Identificador exacto" />
          </label>
          <label>
            Desde (hora local)
            <input name="since" type="datetime-local" />
          </label>
          <label>
            Hasta (hora local)
            <input name="until" type="datetime-local" />
          </label>
          <button className="button secondary">Filtrar actividad</button>
        </form>
        {error && (
          <p role="alert">
            No se pudo actualizar la actividad: {error}. La lectura anterior
            puede estar desactualizada.
          </p>
        )}
        <button className="button secondary" onClick={refresh}>
          Actualizar actividad
        </button>
        {!data ? (
          <p>Consultando actividad…</p>
        ) : !data.items.length ? (
          <p>No hay acciones que coincidan.</p>
        ) : (
          <ol className="activity-list">
            {data.items.map((item) => (
              <li key={item.seq}>
                <div>
                  <strong>{item.action}</strong>
                  <time>{date(item.created_at)}</time>
                </div>
                <p>{item.detail}</p>
                <small>Operador: {item.actor}</small>
                {item.experiment_id && (
                  <Link href={link("/experimentos", item.experiment_id)}>
                    Abrir ejecución {item.experiment_id}
                  </Link>
                )}
              </li>
            ))}
          </ol>
        )}
        <div className="context-links">
          <button
            className="button secondary"
            disabled={!previous.length}
            onClick={() => {
              setCursor(previous.at(-1) ?? null);
              setPrevious((p) => p.slice(0, -1));
            }}
          >
            Actividad anterior
          </button>
          <button
            className="button secondary"
            disabled={!data?.next_cursor}
            onClick={() => {
              setPrevious((p) => [...p, cursor]);
              setCursor(data!.next_cursor);
            }}
          >
            Más actividad
          </button>
        </div>
      </section>
    </>
  );
}
