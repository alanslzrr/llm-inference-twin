"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { components } from "../lib/api.generated";
import { date, number, useContextLink, useRead } from "../lib/observation";
type Change = components["schemas"]["ProfileChange"];
type Operation = components["schemas"]["Operation"];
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
type Result = {
  timings?: Record<string, number>;
  evaluation?: Evaluation;
};
const terminal = new Set(["completed", "cancelled", "failed", "interrupted"]);
const phases: Record<string, string> = {
  accepted: "Aceptado",
  draining: "Llegadas en pausa · drenando",
  restarting: "Reiniciando el motor",
  verifying: "Verificando la configuración",
  warming: "Calentando",
  completed: "Aplicado",
  cancelled: "Cancelado",
  failed: "Fallido",
  interrupted: "Interrumpido",
};
const reasons: Record<string, string> = {
  drain_timeout:
    "El drenaje superó el límite. El motor sigue con el perfil anterior y las peticiones activas se conservan.",
  experiment_stopping: "El experimento se detuvo antes del reinicio.",
  experiment_finished_before_change:
    "El experimento terminó antes de aplicar el cambio.",
};
const abstentions: Record<string, string> = {
  calibration_unavailable: "sin referencia congelada",
  speed_not_calibrated: "ritmo distinto del calibrado",
  change_not_applied: "el cambio no llegó a aplicarse",
  observed_window_not_evaluable:
    "sin una ventana completa y válida tras el cambio",
  outside_training_bounds: "carga fuera del dominio calibrado",
  insufficient_samples: "menos de 100 envíos",
};
const timings: Record<string, string> = {
  server_drain_s: "Cola del motor vacía",
  restart_s: "Reinicio",
  warmup_s: "Calentamiento",
};
const seconds = (value: number | null | undefined) =>
  typeof value === "number" ? `${number(value / 1000, 2)} s` : "—";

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

/** Shared confirmation for Servicio and Gemelo; the key survives a reload. */
export function ConfirmChange({
  experimentId,
  current,
  target,
  scenarioId = null,
  onAccepted,
}: {
  experimentId: string;
  current: string;
  target: string;
  scenarioId?: string | null;
  onAccepted?: (id: string) => void;
}) {
  const storage = "twin.pending-change";
  const body = {
    experiment_id: experimentId,
    profile: target,
    scenario_id: scenarioId,
  };
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
    <div className="experiment-review change-confirm">
      <h3>
        Cambiar de {current} a {target}
      </h3>
      <p>
        Las llegadas del experimento se pausan hasta que terminan las peticiones
        enviadas, con un máximo de 90 s. El motor se reinicia con {target} y la
        carga se reanuda cuando su configuración está verificada y caliente. El
        resto del calendario se desplaza lo que dura la pausa.
      </p>
      {scenarioId && (
        <p>
          Lo recomienda el escenario <code>{scenarioId}</code>; se vuelve a
          comprobar al confirmar.
        </p>
      )}
      {error && (
        <p role="alert" className="experiment-alert">
          {error}
        </p>
      )}
      <label className="check-label">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        Autorizo reiniciar el motor con el perfil {target}.
      </label>
      <button
        className="button primary"
        disabled={busy || !confirmed}
        onClick={() => void apply()}
      >
        Aplicar {target}
      </button>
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
  if (!data)
    return <p role="status">{error ?? "Consultando el cambio de perfil…"}</p>;
  return (
    <section className="change-status" aria-label="Seguimiento del cambio">
      <div className="panel-heading">
        <h3>
          {data.previous} → {data.profile}
        </h3>
        <span className="badge neutral" role="status">
          {phases[data.state] ?? data.state}
        </span>
      </div>
      {data.reason && data.state !== "completed" && (
        <p>{reasons[data.reason] ?? data.reason}</p>
      )}
      <ol className="activity-list">
        {data.phases.map((p) => (
          <li key={`${p.phase}-${p.at}`}>
            <div>
              <strong>{phases[p.phase] ?? p.phase}</strong>
              <time>{date(p.at)}</time>
            </div>
          </li>
        ))}
      </ol>
      {result.timings && (
        <dl className="asset-detail">
          {Object.entries(result.timings).map(([key, value]) => (
            <div key={key}>
              <dt>{timings[key] ?? key}</dt>
              <dd>{number(value, 1)} s</dd>
            </div>
          ))}
        </dl>
      )}
      {data.state === "completed" &&
        (!evaluation ? (
          <p className="muted">
            La evaluación se enlaza al terminar la ejecución, con la primera
            ventana completa tras el cambio.
          </p>
        ) : (
          <Assessment change={data} evaluation={evaluation} />
        ))}
      <div className="context-links">
        <Link href={link("/experimentos", data.experiment_id)}>
          Ver la ejecución
        </Link>
        <Link href={link("/actividad", data.experiment_id)}>
          Ver la actividad
        </Link>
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
    <section aria-label="Evaluación posterior">
      <h4>Primera ventana completa tras el cambio</h4>
      {e.state !== "evaluated" && (
        <p>No evaluable: {abstentions[e.reason ?? ""] ?? e.reason}.</p>
      )}
      {e.window && (
        <p>
          Del segundo {number(e.window.start_offset_s, 0)} al{" "}
          {number(e.window.end_offset_s, 0)} de la ejecución ·{" "}
          {e.window.sample_count} envíos · cola vacía al reanudar.
        </p>
      )}
      {e.predicted && (
        <div
          className="table-scroll"
          role="region"
          aria-label="Previsto frente a observado"
          tabIndex={0}
        >
          <table>
            <thead>
              <tr>
                <th>Perfil</th>
                <th>P95 previsto</th>
                <th>P95 observado</th>
                <th>Error</th>
                <th>Rendimiento previsto / observado</th>
              </tr>
            </thead>
            <tbody>
              {[change.profile, change.previous].map((profile) => {
                const applied = profile === change.profile;
                const predicted = e.predicted?.[profile];
                return (
                  <tr key={profile}>
                    <th>
                      {profile} · {applied ? "aplicado" : "sin cambiar"}
                    </th>
                    <td>
                      {predicted
                        ? seconds(predicted.p95_ttft_ms)
                        : (abstentions[e.abstentions?.[profile] ?? ""] ?? "—")}
                    </td>
                    <td>{applied ? seconds(e.observed?.p95_ttft_ms) : "—"}</td>
                    <td>
                      {applied && e.relative_errors?.p95_ttft_ms !== undefined
                        ? `${number(e.relative_errors.p95_ttft_ms * 100, 1)} %`
                        : "—"}
                    </td>
                    <td>
                      {number(predicted?.completed_requests_per_second)} /{" "}
                      {applied
                        ? number(e.observed?.completed_requests_per_second)
                        : "—"}{" "}
                      /s
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {e.transition && (
        <p>
          Coste de la transición, medido aparte:{" "}
          {number(e.transition.paused_seconds, 1)} s sin admitir llegadas,{" "}
          {e.transition.in_flight_at_pause} peticiones en curso al pausar y{" "}
          {e.transition.deferred_arrivals} llegadas desplazadas.
        </p>
      )}
    </section>
  );
}

/** Servicio: choose another profile while a replay runs, then follow the change. */
export function ProfileControl({
  experimentId,
  effective,
  pendingId,
  profiles,
}: {
  experimentId: string | null;
  effective: string | null;
  pendingId: string | null;
  profiles: string[];
}) {
  const [target, setTarget] = useState<string | null>(null);
  const [followed, setFollowed] = useState<string | null>(null);
  const latest = useRead<Change[]>("/api/profile-changes?limit=1", 5000);
  const shown = pendingId ?? followed ?? latest.data?.[0]?.id ?? null;
  const ready = !!experimentId && !!effective && !pendingId;
  return (
    <section aria-labelledby="change-title">
      <h3 id="change-title">Cambio de perfil</h3>
      {!ready ? (
        !pendingId && (
          <p>
            El perfil se cambia mientras un experimento reproduce su carga con
            un perfil verificado.
          </p>
        )
      ) : (
        <div className="asset-selector" aria-label="Perfil destino">
          {profiles
            .filter((p) => p !== effective)
            .map((p) => (
              <button
                key={p}
                className="button secondary"
                aria-pressed={target === p}
                onClick={() => setTarget(p)}
              >
                Cambiar a {p}
              </button>
            ))}
        </div>
      )}
      {ready && target && (
        <ConfirmChange
          experimentId={experimentId!}
          current={effective!}
          target={target}
          onAccepted={(id) => {
            setFollowed(id);
            setTarget(null);
          }}
        />
      )}
      {shown && <ChangeStatus key={shown} id={shown} />}
    </section>
  );
}
