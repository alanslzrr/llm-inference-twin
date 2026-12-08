import { Badge } from "./ui/badge";

/** "No evaluable" with its reason at the same weight as a value, so the cause is read, not skipped. */
export function NotEvaluable({
  label = "No evaluable",
  reason,
}: {
  label?: string;
  reason?: string | null;
}) {
  return (
    <span className="not-evaluable">
      <Badge tone="neutral" dot>
        {label}
      </Badge>
      {reason && <span>{reason}</span>}
    </span>
  );
}
