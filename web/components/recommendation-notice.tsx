"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { components } from "../lib/api.generated";
import { profileShort } from "../lib/labels";
import { useObservation, useRead } from "../lib/observation";
import { Button } from "./ui/button";
import { Surface } from "./ui/surface";

type Forecast = components["schemas"]["Forecast"];
const STORAGE = "twin.dismissed-advice";

function dismissedKeys(): string[] {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE) ?? "[]");
  } catch {
    return [];
  }
}

/**
 * The forecast's advice reaches the operator in any section, because it
 * expires at the next boundary. Servicio already shows it next to the change.
 */
export function RecommendationNotice() {
  const pathname = usePathname();
  const { data: observation } = useObservation();
  const experimentId = observation?.active_experiment_id ?? null;
  const effective = observation?.engine.effective_profile ?? null;
  const { data: forecasts } = useRead<Forecast[]>(
    experimentId ? `/api/experiments/${experimentId}/forecasts` : null,
  );
  const [dismissed, setDismissed] = useState<string[]>([]);
  useEffect(() => setDismissed(dismissedKeys()), []);
  const latest = forecasts?.at(-1);
  const advice = latest?.recommendation as
    { decision?: string; profile?: string | null } | undefined;
  const key = latest ? `${experimentId}:${latest.index}` : null;
  const target = advice?.decision === "change" ? advice.profile : null;
  const show =
    !!experimentId &&
    !!latest &&
    latest.experiment_id === experimentId &&
    !!target &&
    effective === latest.current_profile &&
    !observation?.pending_change_id &&
    pathname !== "/servicio" &&
    !dismissed.includes(key!);
  if (!show) return null;
  const name = profileShort[target] ?? target;
  return (
    <Surface className="advice-notice" role="status" aria-label="Recomendación">
      <p>
        <strong>El gemelo recomienda cambiar a {name}</strong>
        <span className="muted">
          Previsión de la ventana {latest.index + 1}. Vale hasta la siguiente.
        </span>
      </p>
      <div className="advice-actions">
        <Link href={`/servicio?id=${experimentId}`}>Revisar el cambio</Link>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            const next = [...dismissedKeys(), key!].slice(-20);
            try {
              sessionStorage.setItem(STORAGE, JSON.stringify(next));
            } catch {}
            setDismissed(next);
          }}
        >
          Descartar
        </Button>
      </div>
    </Surface>
  );
}
