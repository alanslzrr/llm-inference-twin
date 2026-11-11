"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowClockwise,
  Desktop,
  Cpu,
  Intersect,
  Pulse,
  Info,
  PlugsConnected,
} from "@phosphor-icons/react";

type State = "loading" | "connected" | "disconnected";
export function Overview() {
  const [state, setState] = useState<State>("loading");
  const [updated, setUpdated] = useState<string | null>(null);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    setState("loading");
    try {
      const result = await fetch("/api/system", {
        cache: "no-store",
        signal: signal ?? AbortSignal.timeout(5000),
      });
      if (result.status === 401) {
        window.location.replace("/acceso?reason=session");
        return;
      }
      if (result.status === 403) {
        window.location.replace("/sin-permiso");
        return;
      }
      if (!result.ok) throw new Error("unavailable");
      setState("connected");
      setUpdated(
        new Date().toLocaleTimeString("es", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
      );
    } catch {
      if (!signal?.aborted) setState("disconnected");
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">VISTA GENERAL</p>
          <h1>Resumen</h1>
          <p>El estado de tu servicio y el siguiente paso para observarlo.</p>
        </div>
        <button
          className="button secondary"
          disabled={state === "loading"}
          onClick={() => void refresh()}
        >
          <ArrowClockwise size={17} aria-hidden />
          {state === "loading" ? "Comprobando…" : "Actualizar"}
        </button>
      </div>
      <section
        className={`status-strip ${state === "disconnected" ? "warning" : ""}`}
        aria-label="Conexión"
        aria-live="polite"
        aria-busy={state === "loading"}
      >
        <PlugsConnected size={21} aria-hidden />
        <div>
          <strong>
            {state === "loading"
              ? "Comprobando conexión"
              : state === "connected"
                ? "Aplicación conectada"
                : "Sin conexión con el servicio de control"}
          </strong>
          <span>
            {state === "connected"
              ? "El motor de inferencia todavía no está configurado."
              : state === "loading"
                ? "Consultando el servicio local…"
                : "No podemos actualizar el estado. Vuelve a intentarlo."}
          </span>
        </div>
        {updated && state === "connected" && (
          <small>Comprobado a las {updated}</small>
        )}
      </section>
      <div className="metric-grid" aria-label="Métricas del servicio">
        {[
          ["P95 de TTFT", "ms"],
          ["Solicitudes completadas", "solicitudes/s"],
          ["Tokens generados", "tokens/s"],
          ["Errores", "solicitudes"],
        ].map(([label, unit]) => (
          <section className="metric" key={label}>
            <p>{label}</p>
            <div>
              <span className="metric-empty" aria-label="Sin datos">
                —
              </span>
              <span>{unit}</span>
            </div>
            <small>Sin mediciones</small>
          </section>
        ))}
      </div>
      <div className="overview-grid">
        <section className="panel asset-panel">
          <div className="panel-heading">
            <h2>Servicio de inferencia</h2>
            <span className="badge neutral">Sin configurar</span>
          </div>
          <p className="muted">Una instancia local. Un estado que observar.</p>
          <div className="asset-flow">
            <div className="asset-node">
              <span className="node-icon">
                <Desktop size={27} aria-hidden />
              </span>
              <strong>Equipo local</strong>
              <small>Banco de pruebas</small>
            </div>
            <span className="flow-line" aria-hidden />
            <div className="asset-node pending">
              <span className="node-icon">
                <Cpu size={27} aria-hidden />
              </span>
              <strong>Motor y modelo</strong>
              <small>Pendientes de configurar</small>
            </div>
          </div>
          <div className="panel-bottom">
            <span>La disponibilidad se verificará al iniciar el motor.</span>
            <Link href="/servicio">
              Ver servicio <ArrowRight size={16} aria-hidden />
            </Link>
          </div>
        </section>
        <section className="panel twin-panel">
          <span className="twin-symbol">
            <Intersect size={32} aria-hidden />
          </span>
          <h2>
            Primero medir. <br />
            Después predecir.
          </h2>
          <p>
            El gemelo necesita mediciones del servicio para comparar perfiles y
            estimar su respuesta.
          </p>
          <span className="badge neutral">Pendiente de calibración</span>
          <Link className="text-link" href="/gemelo">
            Explorar el gemelo <ArrowRight size={16} aria-hidden />
          </Link>
        </section>
      </div>
      <section className="panel measurement-panel">
        <div className="panel-heading">
          <div>
            <h2>Observaciones del servicio</h2>
            <p className="muted">
              Los resultados aparecerán cuando ejecutes una carga.
            </p>
          </div>
          <span className="badge neutral">Sin ejecuciones</span>
        </div>
        <div className="empty-chart">
          <Pulse size={30} aria-hidden />
          <h3>Todavía no hay mediciones</h3>
          <p>
            Configura el motor y prepara una carga para registrar el
            comportamiento real del servicio.
          </p>
          <Link href="/experimentos" className="button secondary">
            Ver experimentos <ArrowRight size={16} aria-hidden />
          </Link>
        </div>
        <div className="info-line">
          <Info size={16} aria-hidden />
          Las métricas observadas y las predicciones se mostrarán por separado.
        </div>
      </section>
    </>
  );
}
