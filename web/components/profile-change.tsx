"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { components } from "../lib/api.generated";
import {
  label,
  plural,
  profileShort,
  reasonText,
  states,
  stepStatus,
  terminal,
  tone,
} from "../lib/labels";
import {
  number,
  percent,
  seconds,
  useContextLink,
  useRead,
} from "../lib/observation";
import { NextWindow } from "./forecast";
import { NotEvaluable } from "./not-evaluable";
import { Details } from "./page";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { DataTable } from "./ui/data-table";
import { CollapsePresence, PresenceSwap } from "./ui/presence";
import { Skeleton } from "./ui/skeleton";
import { Timeline } from "./ui/timeline";
type Change = components["schemas"]["ProfileChange"];
type Operation = components["schemas"]["Operation"];
type PauseSummary = components["schemas"]["PauseSummary"];
type Values = { p95_ttft_ms: number; completed_requests_per_second: number };
type Evaluation = {
  state: string;
  reason: string | null;
  window: {
    start_offset_s: number;
    end_offset_s: number;
    sample_count: number;
  } | null;
  predicted?: Record<string, Values | null>;
  abstentions?: Record<string, string>;
  observed?: Values | null;
  relative_errors?: Partial<Values> | null;
  transition?: {
    paused_seconds: number;
    in_flight_at_pause: number;
    deferred_arrivals: number;
  };
};
type Result = { timings?: Record<string, number>; evaluation?: Evaluation };

const phases: Record<string, string> = {
  ...states,
  accepted: "Aceptado",
  draining: "Drenando la cola",
  completed: "Aplicado",
  cancelled: "Cancelado",
};
const reasons: Record<string, string> = {
  drain_timeout:
    "La cola no se vació en 90 s. El motor sigue con el perfil anterior.",
  experiment_stopping: "El experimento se detuvo antes del reinicio.",
  experiment_finished_before_change: "El experimento terminó antes del cambio.",
};
const profileName = (name: string) => profileShort[name] ?? name;

const timings: Record<string, string> = {
  server_drain_s: "Drenaje",
  restart_s: "Reinicio",
  warmup_s: "Calentamiento",
};

async function send(body: object, key: string) {
  const response = await fetch("/api/profile-changes", {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(body),
  });
  if (response.status === 401)
    window.location.replace("/acceso?reason=session");
  if (response.status === 403) window.location.replace("/sin-permiso");
  const answer = await response.json();
  if (!response.ok)
    throw Object.assign(
      new Error(answer.message ?? "No se pudo solicitar el cambio."),
      { status: response.status },
    );
  return answer as Operation;
}

/** Confirmation shared by Servicio and Gemelo; the key survives a reload. */
export function ConfirmChange({
  experimentId,
  current,
  target,
  profiles,
  scenarioId = null,
  forecastIndex = null,
  onAccepted,
}: {
  experimentId: string;
  current: string;
  target: string;
  profiles?: Record<string, { max_num_seqs: number }>;
  scenarioId?: string | null;
  forecastIndex?: number | null;
  onAccepted?: (id: string) => void;
}) {
  const storage = "twin.pending-change";
  const body = {
    experiment_id: experimentId,
    profile: target,
    scenario_id: scenarioId,
    forecast_index: forecastIndex,
  };
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pauses = useRead<PauseSummary>("/api/profile-changes/pauses", 0).data;
  const currentSeqs = profiles?.[current]?.max_num_seqs;
  const targetSeqs = profiles?.[target]?.max_num_seqs;
  const currentLabel = profileName(current);
  const targetLabel = profileName(target);
  const details: [string, string][] = [
    ["Perfil", `${currentLabel} → ${targetLabel}`],
    ...(currentSeqs !== undefined && targetSeqs !== undefined
      ? ([["Secuencias máximas", `${currentSeqs} → ${targetSeqs}`]] as [
          string,
          string,
        ][])
      : []),
    ...(pauses?.count && pauses.min_seconds !== null
      ? ([
          [
            "Parada prevista",
            `${number(pauses.min_seconds, 0)}–${number(pauses.max_seconds, 0)} s · mediana ${number(pauses.median_seconds, 0)} s · ${pauses.count} ${plural(pauses.count, "cambio", "cambios")}`,
          ],
        ] as [string, string][])
      : []),
    ...(pauses
      ? ([
          ["Límite de drenaje", `${number(pauses.drain_limit_seconds, 0)} s`],
        ] as [string, string][])
      : []),
    ...(scenarioId
      ? ([["Escenario", scenarioId.slice(0, 8)]] as [string, string][])
      : []),
    ...(forecastIndex !== null
      ? ([["Previsión", `Ventana ${forecastIndex + 1}`]] as [string, string][])
      : []),
  ];
  async function apply() {
    setBusy(true);
    setError(null);
    let saved: { key: string; body: object } | null = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(storage) ?? "null");
    } catch {}
    const key =
      saved && JSON.stringify(saved.body) === JSON.stringify(body)
        ? saved.key
        : crypto.randomUUID();
    sessionStorage.setItem(storage, JSON.stringify({ key, body }));
    try {
      const operation = await send(body, key);
      sessionStorage.removeItem(storage);
      onAccepted?.(operation.id);
    } catch (e) {
      // A rejection is final; only a lost answer keeps the key for the retry.
      if ((e as { status?: number }).status !== 503)
        sessionStorage.removeItem(storage);
      setError(e instanceof Error ? e.message : "Sin conexión");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="callout">
      <h3>
        Cambiar de {currentLabel} a {targetLabel}
      </h3>
      <Details compact items={details} />
      <p>
        Pausa las llegadas hasta vaciar la cola, reinicia el motor con{" "}
        {targetLabel} y reanuda la carga donde quedó.
      </p>
      {forecastIndex !== null && (
        <p className="muted">
          Si llega una previsión más reciente, la orden se rechaza y hay que
          revisarla.
        </p>
      )}
      <Checkbox
        label={`Autorizo reiniciar el motor con el perfil ${targetLabel}.`}
        checked={confirmed}
        onCheckedChange={(value) => setConfirmed(value === true)}
      />
      <Button disabled={!confirmed} loading={busy} onClick={() => void apply()}>
        Aplicar {targetLabel}
      </Button>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </div>
  );
}

export function ChangeStatus({ id }: { id: string }) {
  const link = useContextLink();
  const [done, setDone] = useState(false);
  const { data, error } = useRead<Change>(
    `/api/profile-changes/${id}`,
    done ? 0 : 3000,
  );
  const result = (data?.result ?? {}) as Result;
  const evaluation = result.evaluation;
  useEffect(() => {
    if (
      data &&
      terminal.has(data.state) &&
      (data.state !== "completed" || evaluation)
    )
      setDone(true);
  }, [data, evaluation]);
  if (!data) {
    if (error) {
      return (
        <p role="status" className="muted">
          {error}
        </p>
      );
    }
    return <Skeleton label="Cargando el cambio" lines={4} minHeight={180} />;
  }
  return (
    <section className="subsection" aria-label="Seguimiento del cambio">
      <div className="subsection-header">
        <h3>
          {profileName(data.previous)} → {profileName(data.profile)}
        </h3>
        <Badge tone={tone(data.state)} role="status">
          {label(phases, data.state)}
        </Badge>
      </div>
      {data.reason && data.state !== "completed" && (
        <p>{reasons[data.reason] ?? data.reason}</p>
      )}
      <Timeline
        label="Fases del cambio"
        now={Date.now()}
        events={data.phases.map((p) => ({
          id: `${p.phase}-${p.at}`,
          at: p.at,
          title: label(phases, p.phase),
          status: stepStatus(
            p.phase,
            data.phases.every(
              (other) => Date.parse(other.at) <= Date.parse(p.at),
            ),
            !terminal.has(data.state),
          ),
        }))}
      />
      {result.timings && Object.keys(result.timings).length > 0 && (
        <Details
          items={Object.entries(result.timings).map(([key, value]) => [
            timings[key] ?? key,
            `${number(value, 1)} s`,
          ])}
        />
      )}
      {data.state === "completed" && (
        <PresenceSwap
          viewKey={evaluation ? "assessment" : "pending"}
          direction={evaluation ? 1 : -1}
          axis="y"
        >
          {evaluation ? (
            <Assessment change={data} evaluation={evaluation} />
          ) : (
            <p className="muted">
              La evaluación aparece al terminar la ejecución.
            </p>
          )}
        </PresenceSwap>
      )}
      <div className="links">
        <Link href={link("/experimentos", data.experiment_id)}>
          Ver ejecución
        </Link>
        {data.scenario_id && (
          <Link
            href={link("/gemelo", data.experiment_id, {
              scenario: data.scenario_id,
            })}
          >
            Ver escenario
          </Link>
        )}
        <Link href={link("/actividad", data.experiment_id)}>Ver actividad</Link>
      </div>
    </section>
  );
}

function Assessment({
  change,
  evaluation: e,
}: {
  change: Change;
  evaluation: Evaluation;
}) {
  return (
    <section className="subsection" aria-label="Evaluación posterior">
      <h4>Primera ventana tras el cambio</h4>
      {e.state !== "evaluated" && (
        <p>
          <NotEvaluable reason={reasonText([e.reason])} />
        </p>
      )}
      {e.window && (
        <p className="muted tabular-nums">
          Segundos {number(e.window.start_offset_s, 0)}–
          {number(e.window.end_offset_s, 0)} ·{" "}
          {number(e.window.sample_count, 0)}{" "}
          {plural(e.window.sample_count, "envío", "envíos")}
        </p>
      )}
      {e.predicted && (
        <DataTable
          label="Previsto frente a observado"
          rowKey="key"
          rows={[change.profile, change.previous].map((profile, idx) => {
            const applied = idx === 0;
            const predicted = e.predicted?.[profile];
            return {
              key: `${idx}-${profile}`,
              profile: `${profileName(profile)}${applied ? " · aplicado" : ""}`,
              predicted: predicted
                ? seconds(predicted.p95_ttft_ms)
                : reasonText([e.abstentions?.[profile]]) || "—",
              observed: applied ? seconds(e.observed?.p95_ttft_ms) : "—",
              error:
                applied && e.relative_errors?.p95_ttft_ms !== undefined
                  ? percent(e.relative_errors.p95_ttft_ms)
                  : "—",
              throughput: `${number(predicted?.completed_requests_per_second, 2)} / ${
                applied
                  ? number(e.observed?.completed_requests_per_second, 2)
                  : "—"
              }`,
            };
          })}
          columns={[
            { key: "profile", label: "Perfil", sortable: false },
            {
              key: "predicted",
              label: "P95 previsto",
              numeric: true,
              sortable: false,
            },
            {
              key: "observed",
              label: "P95 observado",
              numeric: true,
              sortable: false,
            },
            { key: "error", label: "Error", numeric: true, sortable: false },
            {
              key: "throughput",
              label: "Completadas/s (prev. / obs.)",
              numeric: true,
              sortable: false,
            },
          ]}
        />
      )}
      {e.transition && (
        <Details
          items={[
            [
              "Sin admitir llegadas",
              `${number(e.transition.paused_seconds, 1)} s`,
            ],
            ["En curso al pausar", number(e.transition.in_flight_at_pause, 0)],
            ["Llegadas desplazadas", number(e.transition.deferred_arrivals, 0)],
          ]}
        />
      )}
    </section>
  );
}

/** Servicio: change the profile while a replay runs, then follow the change. */
export function ProfileControl({
  experimentId,
  effective,
  pendingId,
  profiles,
  embedded = false,
}: {
  experimentId: string | null;
  effective: string | null;
  pendingId: string | null;
  profiles: Record<string, { max_num_seqs: number }>;
  embedded?: boolean;
}) {
  const [target, setTarget] = useState<string | null>(null);
  const [shownTarget, setShownTarget] = useState<string | null>(null);
  const [followed, setFollowed] = useState<string | null>(null);
  const latest = useRead<Change[]>("/api/profile-changes?limit=1", 5000);
  const shown = pendingId ?? followed ?? latest.data?.[0]?.id ?? null;
  const otherProfiles = Object.keys(profiles ?? {}).filter(
    (p) => p !== effective,
  );
  const ready = !!experimentId && !!effective && !pendingId;
  const confirmOpen = ready && !!target;
  if (confirmOpen && target !== shownTarget) setShownTarget(target);
  const content = (
    <>
      {experimentId && !pendingId && (
        <NextWindow
          experimentId={experimentId}
          effective={effective}
          profiles={profiles}
          control={ready}
          onAccepted={(id) => {
            setFollowed(id);
            setTarget(null);
          }}
        />
      )}
      {ready ? (
        otherProfiles.length > 0 ? (
          <div className="actions">
            {otherProfiles.map((p) => (
              <Button
                key={p}
                variant="secondary"
                aria-pressed={target === p}
                onClick={() => setTarget(p)}
              >
                Cambiar a {profileName(p)}
              </Button>
            ))}
          </div>
        ) : (
          <p className="muted">
            No hay otro perfil disponible para cambiar durante esta ejecución.
          </p>
        )
      ) : (
        !pendingId && (
          <p className="muted">
            Disponible mientras un experimento reproduce su carga.
          </p>
        )
      )}
      <CollapsePresence open={confirmOpen}>
        {shownTarget && experimentId && effective && (
          <ConfirmChange
            key={shownTarget}
            experimentId={experimentId}
            current={effective}
            target={shownTarget}
            profiles={profiles}
            onAccepted={(id) => {
              setFollowed(id);
              setTarget(null);
            }}
          />
        )}
      </CollapsePresence>
      {shown && <ChangeStatus key={shown} id={shown} />}
    </>
  );
  if (embedded) return <div className="subsection">{content}</div>;
  return (
    <section className="subsection" aria-labelledby="change-title">
      <h3 id="change-title">Cambio de perfil</h3>
      {content}
    </section>
  );
}
