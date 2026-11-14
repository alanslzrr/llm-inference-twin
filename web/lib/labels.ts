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
export const calibrationStatuses: Record<string, string> = {
  not_prepared: "Sin preparar",
  campaign_incomplete: "Campaña incompleta",
  insufficient_validation: "Validación insuficiente",
  ready_to_freeze: "Lista para congelar",
  frozen_for_test: "Congelado",
  unavailable: "Evidencia no verificable",
};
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
