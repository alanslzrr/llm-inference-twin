"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { LiveService } from "./live-service";
import { Results } from "./results";
import {
  useRead,
  useContextLink,
  date,
  type Page,
  type Experiment,
} from "../lib/observation";
export function Overview() {
  const search = useSearchParams();
  const link = useContextLink();
  const { data, error } = useRead<Page<Experiment>>(
    "/api/experiments?limit=20",
  );
  const id = search.get("id") ?? data?.items[0]?.id;
  return (
    <>
      <LiveService />
      <section className="panel observation-panel">
        <h2>Historial de mediciones</h2>
        {error && <p role="alert">No se pudo leer el historial.</p>}
        <label>
          Experimento observado
          <select
            value={id ?? ""}
            onChange={(e) =>
              window.history.replaceState(
                null,
                "",
                link("/resumen", e.target.value),
              )
            }
          >
            <option value="" disabled>
              Selecciona una ejecución
            </option>
            {id && !data?.items.some((r) => r.id === id) && (
              <option value={id}>{id}</option>
            )}
            {data?.items.map((r) => (
              <option value={r.id} key={r.id}>
                {date(r.created_at)} · {r.state} · {r.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
        {data && !data.items.length && (
          <p>
            Todavía no hay mediciones.{" "}
            <Link href={link("/experimentos")}>Preparar un experimento</Link>
          </p>
        )}
      </section>
      {id && <Results id={id} />}
    </>
  );
}
