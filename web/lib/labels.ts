/** Spanish names for the states, phases and audit actions the backend reports. */
export const states: Record<string, string> = {
  accepted: "Aceptado",
  running: "En curso",
  stopping: "Deteniendo",
  draining: "Drenando",
  completed: "Completado",
  cancelled: "Detenido",
  failed: "Fallido",
  interrupted: "Interrumpido",
  awaiting_reconciliation: "Pendiente de reconciliar",
  preparing: "Preparando",
  starting: "Arrancando el motor",
  warming: "Calentando",
  replaying: "Reproduciendo",
  changing_profile: "Cambiando de perfil",
  restarting: "Reiniciando el motor",
  verifying: "Verificando",
};
export const actions: Record<string, string> = {
  load_prepared: "Carga revisada",
  accepted: "Experimento aceptado",
  phase: "Fase",
  stop_requested: "Parada solicitada",
  completed: "Experimento completado",
  cancelled: "Experimento detenido",
  failed: "Experimento fallido",
  interrupted: "Experimento interrumpido",
  rejected: "Solicitud rechazada",
  profile_change_requested: "Cambio de perfil solicitado",
  profile_change_phase: "Fase del cambio",
  profile_change_completed: "Cambio aplicado",
  profile_change_cancelled: "Cambio cancelado",
  profile_change_failed: "Cambio fallido",
  profile_change_interrupted: "Cambio interrumpido",
  twin_forecast: "Previsión del gemelo",
};
export const terminal = new Set([
  "completed",
  "cancelled",
  "failed",
  "interrupted",
]);
export const profiles: Record<string, string> = {
  serial: "Serial · 1 secuencia",
  concurrent: "Concurrente · 4 secuencias",
};
export const profileShort: Record<string, string> = {
  serial: "Serial (1 sec.)",
  concurrent: "Concurrente (4 sec.)",
};
export const loadNames: Record<string, string> = {
  "calibration-smoke": "Prueba breve · 500 s",
  "admission-low": "Admisión · baja",
  "calibration-low": "Calibración · baja",
  "calibration-medium": "Calibración · media",
  "calibration-high": "Calibración · alta",
  "calibration-high-low": "Calibración · alta→baja",
  "tuning-low": "Ajuste · baja",
  "tuning-medium": "Ajuste · media",
  "tuning-high": "Ajuste · alta",
  "tuning-high-low": "Ajuste · alta→baja",
  "test-day1-low": "Test día 1 · baja",
  "test-day1-medium": "Test día 1 · media",
  "test-day1-high": "Test día 1 · alta",
  "test-day1-high-low": "Test día 1 · alta→baja",
  "test-day2-low": "Test día 2 · baja",
  "test-day2-medium": "Test día 2 · media",
  "test-day2-high": "Test día 2 · alta",
  "test-day2-high-low": "Test día 2 · alta→baja",
};
export const loadLabel = (name: string | null | undefined) =>
  name ? (loadNames[name] ?? name) : "Carga registrada";
export const calibrationStatuses: Record<string, string> = {
  not_prepared: "Sin preparar",
  campaign_incomplete: "Campaña incompleta",
  insufficient_validation: "Validación insuficiente",
  ready_to_freeze: "Lista para congelar",
  frozen_for_test: "Validado y congelado",
  unavailable: "Evidencia no verificable",
};
export type ExperimentDiagnostics = {
  resource_guard?: string[];
  swap_before_mib?: number;
  swap_after_mib?: number;
  swap_delta_mib?: number;
  swap_limit_mib?: number;
  failure?: string;
  invalid_reasons?: string[];
};
const invalidLabels: Record<string, string> = {
  resource_or_operator_abort: "Abortado por límite de recursos o parada",
  scheduler_late: "Retraso del emisor por encima del límite permitido",
  requests_not_emitted: "Quedaron peticiones planificadas sin enviar",
  unsuccessful_requests: "Hubo peticiones sin respuesta válida",
  engine_verification_failed:
    "No se pudo verificar el cierre de contadores del motor",
  in_flight_limit_reached: "Se alcanzó el máximo de peticiones simultáneas",
};
/** Explains why a failed or interrupted run stopped in actionable Spanish. */
export function explainDiagnostics(
  diagnostics: ExperimentDiagnostics | null | undefined,
  state: string,
): string | null {
  if (!diagnostics) return null;
  if (diagnostics.resource_guard?.length) {
    if (
      typeof diagnostics.swap_delta_mib === "number" &&
      typeof diagnostics.swap_limit_mib === "number"
    ) {
      return `Abortado por guardia de memoria: el swap creció +${Math.round(diagnostics.swap_delta_mib)} MiB (límite ${Math.round(diagnostics.swap_limit_mib)} MiB). Cierra aplicaciones pesadas para liberar RAM antes de repetir.`;
    }
    return "Abortado por guardia de memoria del equipo. Libera memoria cerrando aplicaciones pesadas antes de repetir.";
  }
  const reasons = diagnostics.invalid_reasons ?? [];
  if (reasons.includes("scheduler_late")) {
    return "Abortado por retraso de planificación del emisor (carga del sistema en segundo plano).";
  }
  if (reasons.length) {
    return reasons.map((r) => invalidLabels[r] ?? r).join(". ") + ".";
  }
  if (diagnostics.failure && state === "failed") {
    return `Fallo de conexión o ejecución del motor (${diagnostics.failure}).`;
  }
  return null;
}
export const label = (names: Record<string, string>, key: string) =>
  names[key] ?? key;
/** Badge tone for an experiment or change state. */
export function tone(state: string) {
  if (state === "completed") return "success" as const;
  if (state === "failed" || state === "awaiting_reconciliation")
    return "danger" as const;
  if (state === "interrupted" || state === "cancelled")
    return "warning" as const;
  return "info" as const;
}
