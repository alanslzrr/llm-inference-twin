"use client";
import Link from "next/link";
import { useState } from "react";
import { ArrowClockwise } from "@phosphor-icons/react";
import {
  useRead,
  useContextLink,
  number,
  date,
  type Observation,
} from "../lib/observation";
import { ProfileControl } from "./profile-change";

export function LiveService({ full = false }: { full?: boolean }) {
  const { data, error, age, refresh } =
    useRead<Observation>("/api/observation");
  const calibration = useRead<{
    calibrated: boolean;
    profiles: Record<string, unknown>;
  }>(full ? "/api/calibration" : null, 0);
  const [node, setNode] = useState("service");
  const link = useContextLink();
  const stale =
    !!data &&
    Math.max(age ?? 0, (Date.now() - Date.parse(data.observed_at)) / 1000) >
      data.stale_after_seconds;
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">OBSERVACIÓN LOCAL</p>
          <h1>{full ? "Servicio" : "Resumen"}</h1>
          <p>
            Estado actual del motor y resultados medidos, con su alcance de
            validez.
          </p>
        </div>
        <button
          className="button secondary"
          disabled={!data && !error}
          onClick={refresh}
        >
          <ArrowClockwise size={17} aria-hidden />
          {!data && !error ? "Comprobando…" : "Actualizar"}
        </button>
      </div>
      <section
        className={`status-strip ${error || stale ? "warning" : ""}`}
        aria-label="Conexión"
        aria-live="polite"
      >
        <div>
          <strong>
            {error
              ? "Sin conexión con el servicio de control"
              : stale
                ? "Observación desactualizada"
                : data
                  ? "Aplicación conectada"
                  : "Comprobando conexión"}
          </strong>
          <span>
            {error
              ? "Los últimos datos conservados no confirman el estado actual."
              : data
                ? data.engine.connected
                  ? data.engine.model_verified
                    ? "Motor conectado · identidad del modelo verificada"
                    : "Motor conectado · identidad no verificada"
                  : "Motor no accesible · no se confirma disponibilidad"
                : "Consultando el servicio local…"}
          </span>
          {data && (
            <small>
              Observado: {date(data.observed_at)} · antigüedad{" "}
              {Math.max(
                age ?? 0,
                Math.floor((Date.now() - Date.parse(data.observed_at)) / 1000),
              )}{" "}
              s · caduca a los {data.stale_after_seconds} s
            </small>
          )}
        </div>
      </section>
      {data && (
        <>
          <section className="panel observation-panel">
            <h2>Equipo → Servicio → Modelo</h2>
            <div className="asset-selector" aria-label="Seleccionar activo">
              {[
                ["host", "Equipo"],
                ["service", "Servicio local"],
                ["model", "Modelo"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  className="button secondary"
                  aria-pressed={node === key}
                  onClick={() => setNode(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="asset-detail" aria-live="polite">
              {node === "host" && (
                <p>
                  {data.host.name} · {data.host.system} ·{" "}
                  {data.host.architecture}
                </p>
              )}
              {node === "service" && (
                <>
                  <p>
                    Una instancia · perfil efectivo:{" "}
                    <strong>
                      {error || stale
                        ? "No confirmado"
                        : (data.engine.effective_profile ?? "No verificado")}
                    </strong>
                    .
                  </p>
                  <p className="muted">
                    {data.engine.profile_source
                      ? "Evidencia: reserva activa, comando de arranque registrado e identidad del modelo. No es introspección del planificador."
                      : "Un perfil seleccionado para un ensayo no confirma por sí solo la configuración del motor."}
                  </p>
                </>
              )}
              {node === "model" && (
                <p>
                  {data.selection.repo}
                  <br />
                  Revisión <code>{data.selection.revision}</code>
                </p>
              )}
            </div>
            <div className="context-links">
              <Link href={link("/servicio")}>Ver configuración</Link>
              <Link
                href={link(
                  "/experimentos",
                  data.active_experiment_id ?? undefined,
                )}
              >
                Ver experimentos
              </Link>
              <Link href={link("/gemelo")}>Ver el gemelo</Link>
            </div>
          </section>
          <div
            className="metric-grid live-metrics"
            aria-label="Señales actuales del motor"
          >
            {Object.entries(data.signals).map(([key, signal]) => (
              <section className="metric" key={key}>
                <p>
                  {{
                    running: "Solicitudes en ejecución",
                    waiting: "Solicitudes en cola",
                    kv_cache: "Uso de caché KV",
                  }[key] ?? key}
                </p>
                <div>
                  <strong>
                    {number(
                      signal.value === null
                        ? null
                        : key === "kv_cache"
                          ? signal.value * 100
                          : signal.value,
                    )}
                  </strong>
                  <span>{key === "kv_cache" ? "%" : "solicitudes"}</span>
                </div>
                <small>
                  {error
                    ? "Desconectado · último valor"
                    : stale
                      ? "Desactualizado"
                      : signal.quality === "valid"
                        ? "Observado"
                        : "Sin dato verificado"}{" "}
                  · {signal.source}
                </small>
              </section>
            ))}
          </div>
          {full && (
            <section className="panel observation-panel">
              <h2>Modelo y perfiles configurados</h2>
              <p>
                {data.selection.repo} · revisión{" "}
                <code>{data.selection.revision}</code>
              </p>
              <p>
                Contexto {data.selection.configuration.max_model_len} tokens ·
                lote máximo{" "}
                {data.selection.configuration.max_num_batched_tokens} tokens.
              </p>
              <p>
                Versiones fijadas en la selección: Python{" "}
                {data.selection.runtime.python};{" "}
                {Object.entries(data.selection.runtime.packages)
                  .map(([name, version]) => `${name} ${version}`)
                  .join(" · ")}
                . Estas versiones describen el entorno validado del piloto.
              </p>
              <div
                className="table-scroll"
                tabIndex={0}
                role="region"
                aria-label="Perfiles disponibles"
              >
                <table>
                  <caption>
                    Perfiles aptos y su calibración en la referencia congelada
                  </caption>
                  <thead>
                    <tr>
                      <th>Perfil</th>
                      <th>Secuencias máximas</th>
                      <th>Calibración</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(data.selection.profiles).map(
                      ([name, profile]) => (
                        <tr key={name}>
                          <th>{name}</th>
                          <td>{profile.max_num_seqs}</td>
                          <td>
                            {calibration.data?.calibrated &&
                            name in calibration.data.profiles
                              ? "Calibrado"
                              : "Sin calibración vigente"}
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
              <ProfileControl
                experimentId={error || stale ? null : data.active_experiment_id}
                effective={
                  error || stale ? null : data.engine.effective_profile
                }
                pendingId={data.pending_change_id}
                profiles={Object.keys(data.selection.profiles)}
              />
            </section>
          )}
        </>
      )}
    </>
  );
}
