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
/** Outcome of one replayed request. */
export const requestStates: Record<string, string> = {
  completed: "Completada",
  not_sent: "No enviada",
  incomplete: "Incompleta",
  failed: "Fallida",
  timeout: "Sin respuesta a tiempo",
  cancelled: "Cancelada",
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
export const partitionLabels: Record<string, string> = {
  admission: "Admisión",
  calibration: "Calibración",
  tuning: "Ajuste",
  test: "Test",
  independent: "Test / independiente",
};
const activityDetails: Record<string, string> = {
  experiment: "Experimento",
  validated: "Validado",
  "Replay and engine counters verified":
    "Replay y contadores del motor verificados",
  "Replay invalid or engine verification failed; inspect retained evidence":
    "Replay inválido o verificación del motor fallida",
  "Admissions stopped; emitted requests resolved and engine released":
    "Envíos detenidos, peticiones resueltas y motor liberado",
  "Engine release not verified": "No se pudo verificar la liberación del motor",
  "Worker absent; engine port verified free. No automatic replay.":
    "Proceso ausente; puerto del motor libre (sin repetición automática)",
  scenario_source_too_short:
    "La ejecución base es demasiado corta para simular",
  service_busy: "El motor está ocupado o pendiente de reconciliar",
  change_pending: "Ya hay un cambio de perfil en curso",
  experiment_finished_before_change: "El experimento terminó antes del cambio",
  experiment_stopping: "El experimento se detuvo antes del reinicio",
  drain_timeout: "La cola no se vació en 90 s",
  "SystemExit: 1": "Proceso finalizado con error (código 1)",
};
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Translates raw backend audit detail strings into readable Spanish. */
export function formatActivityDetail(
  action: string,
  detail: string | null | undefined,
): string {
  const trimmed = detail?.trim();
  if (!trimmed) return "—";
  if (states[trimmed]) return states[trimmed];
  if (activityDetails[trimmed]) return activityDetails[trimmed];
  if (UUID_RE.test(trimmed)) {
    const short = trimmed.slice(0, 8);
    if (action === "load_prepared") return `Vista previa ${short}`;
    if (action === "stop_requested") return `Parada ${short}`;
    return short;
  }
  const arrow = trimmed.match(/^(\w+)\s*→\s*(\w+)$/);
  if (arrow) {
    const [, from, to] = arrow;
    return `${profileShort[from] ?? from} → ${profileShort[to] ?? to}`;
  }
  const forecastChange = trimmed.match(
    /^(Ventana \d+)\s*·\s*change\s*→\s*(\w+)$/,
  );
  if (forecastChange) {
    const [, win, target] = forecastChange;
    return `${win} · cambiar a ${profileShort[target] ?? target}`;
  }
  const forecastKeep = trimmed.match(/^(Ventana \d+)\s*·\s*keep$/);
  if (forecastKeep) {
    return `${forecastKeep[1]} · mantener perfil`;
  }
  return trimmed;
}
/** Why a window, a forecast or a post-change check could not be evaluated. */
export const notEvaluableReasons: Record<string, string> = {
  invalid_replay: "Replay inválido",
  window_open_or_pending: "Ventana abierta",
  insufficient_sample: "Menos de 100 envíos",
  insufficient_samples: "Menos de 100 envíos",
  missing_first_output: "Falta la primera salida",
  failed_or_censored_requests: "Peticiones fallidas",
  empty_cohort: "Sin envíos",
  empty_forecast_cohort: "Sin envíos en la ventana",
  cut_by_pause: "Cortada por un cambio de perfil",
  insufficient_past_arrivals: "Menos de 100 envíos en la ventana anterior",
  insufficient_completed_outputs: "Menos de 30 salidas completadas",
  no_completed_outputs: "Sin salidas completadas",
  outside_training_bounds: "Fuera del dominio calibrado",
  profile_without_calibration: "Perfil sin calibración",
  missing_or_invalid_features: "Carga no válida",
  calibration_unavailable: "Sin referencia congelada",
  speed_not_calibrated: "Ritmo no calibrado",
  change_not_applied: "Cambio no aplicado",
  observed_window_not_evaluable: "Sin ventana válida tras el cambio",
};
/** Joins reason codes (a list or a comma-separated string) into one readable sentence. */
export function reasonText(
  codes: readonly (string | null | undefined)[] | string | null | undefined,
): string {
  const list = (typeof codes === "string" ? codes.split(",") : (codes ?? []))
    .map((code) => code?.trim())
    .filter((code): code is string => !!code);
  return [...new Set(list.map((code) => notEvaluableReasons[code] ?? code))]
    .map((text, i) => (i === 0 ? text : text[0].toLowerCase() + text.slice(1)))
    .join("; ");
}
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
      Number.isFinite(diagnostics.swap_delta_mib) &&
      typeof diagnostics.swap_limit_mib === "number" &&
      Number.isFinite(diagnostics.swap_limit_mib)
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
/** Spanish singular/plural agreement (1 → singular; 0 or >1 → plural). */
export const plural = (count: number, singular: string, pluralForm: string) =>
  count === 1 ? singular : pluralForm;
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
const failedSteps = new Set([
  "failed",
  "interrupted",
  "rejected",
  "profile_change_failed",
  "profile_change_interrupted",
]);
const stoppedSteps = new Set([
  "cancelled",
  "stopping",
  "stop_requested",
  "profile_change_cancelled",
]);
/** Marker of a step: the newest step of a run still in progress is the active one. */
export function stepStatus(
  step: string,
  newest: boolean,
  running: boolean,
): "done" | "active" | "failed" | "stopped" {
  if (failedSteps.has(step)) return "failed";
  if (stoppedSteps.has(step)) return "stopped";
  return newest && running ? "active" : "done";
}
