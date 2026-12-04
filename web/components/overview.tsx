"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Results } from "./results";
import { EngineSignals, EngineStatus, LiveSyncStatus } from "./engine";
import { NextWindow } from "./forecast";
import { PageHeader, Panel } from "./page";
import { EmptyState } from "./ui/empty-state";
import { Select } from "./ui/select";
import { SkeletonBlock, SkeletonDetails, SkeletonTable } from "./ui/skeleton";
import {
  calibrationStatuses,
  label,
  loadLabel,
  profileShort,
  states,
} from "../lib/labels";
import {
  date,
  experimentLoadName,
  useContextLink,
  useObservation,
  useRead,
  type Experiment,
  type Page,
} from "../lib/observation";

export function Overview() {
  const search = useSearchParams();
  const link = useContextLink();
  const live = useObservation();
  const calibration = useRead<{ status: string; calibrated: boolean }>(
    "/api/calibration",
    0,
  );
  const runs = useRead<Page<Experiment>>("/api/experiments?limit=20");
  const id = search.get("id") ?? runs.data?.items[0]?.id;
  const options = (runs.data?.items ?? []).map((r) => ({
    value: r.id,
    label: [
      loadLabel(experimentLoadName(r)),
      r.input?.profile
        ? (profileShort[String(r.input.profile)] ?? String(r.input.profile))
        : null,
      r.state ? label(states, r.state) : null,
      date(r.created_at),
    ]
      .filter((part): part is string => !!part && part !== "—")
      .join(" · "),
  }));
  if (id && !options.some((o) => o.value === id))
    options.unshift({ value: id, label: `Ejecución ${id.slice(0, 8)}` });
  return (
    <>
      <PageHeader
        title="Resumen"
        actions={
          <LiveSyncStatus
            live={live}
            onRetry={() => {
              live.refresh();
              calibration.refresh();
              runs.refresh();
            }}
          />
        }
      />
      <EngineStatus
        live={live}
        action={
          <span className="links">
            <Link href={link("/servicio")}>Ver servicio y perfiles</Link>
            {calibration.data && (
              <Link href={link("/gemelo")}>
                {calibration.data.status
                  ? `Gemelo · ${label(calibrationStatuses, calibration.data.status)}`
                  : "Gemelo"}
              </Link>
            )}
          </span>
        }
      />
      <EngineSignals live={live} />
      {live.current && live.data?.active_experiment_id && (
        <NextWindow
          experimentId={live.data.active_experiment_id}
          effective={live.data.engine.effective_profile}
          standalone
        />
      )}
      {runs.error && (
        <p role="alert" className="form-error">
          No se pudo leer el historial.
        </p>
      )}
      {runs.data && !runs.data.items.length ? (
        <Panel title="Mediciones">
          <EmptyState
            title="Sin mediciones"
            description="Todavía no se ha ejecutado ningún experimento."
            action={
              <Link href={link("/experimentos")} className="back-link">
                Ir a Experimentos
              </Link>
            }
          />
        </Panel>
      ) : id ? (
        <>
          <div className="toolbar">
            <Select
              label="Experimento"
              value={id}
              options={options}
              onValueChange={(value) =>
                window.history.replaceState(null, "", link("/resumen", value))
              }
            />
          </div>
          <Results id={id} />
        </>
      ) : !runs.data && !runs.error ? (
        <>
          <div className="toolbar" aria-hidden="true">
            <div className="field">
              <SkeletonBlock width="6.5rem" height="1.25rem" index={0} />
              <SkeletonBlock
                width="100%"
                height="var(--control-height-md)"
                index={1}
              />
            </div>
          </div>
          <Panel title="Resultados" label="Resultados medidos">
            <div
              className="stack"
              role="status"
              aria-label="Cargando resultados"
              aria-busy="true"
            >
              <SkeletonDetails rows={5} compact />
              <div className="chart-grid" aria-hidden="true">
                <div className="chart-box">
                  <SkeletonBlock width="60%" height="1.125rem" index={1} />
                  <SkeletonBlock width="100%" height={240} index={2} />
                </div>
                <div className="chart-box">
                  <SkeletonBlock width="64%" height="1.125rem" index={2} />
                  <SkeletonBlock width="100%" height={240} index={3} />
                </div>
              </div>
              <SkeletonTable rows={3} columns={6} />
            </div>
          </Panel>
        </>
      ) : null}
    </>
  );
}
