import type { ReactNode } from "react";
import { Surface } from "./ui/surface";

/** Title row of a section page; actions sit on the right. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

/** A titled surface. `label` names the region when the title is not enough. */
export function Panel({
  title,
  meta,
  label,
  children,
  className,
}: {
  title?: string;
  meta?: ReactNode;
  label?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Surface
      className={["panel", className].filter(Boolean).join(" ")}
      aria-label={label ?? title}
    >
      {(title || meta) && (
        <div className="panel-header">
          {title && <h2>{title}</h2>}
          {meta}
        </div>
      )}
      {children}
    </Surface>
  );
}

/** Label and value rows. */
export function Details({
  items,
  compact = false,
}: {
  items: [string, ReactNode][];
  compact?: boolean;
}) {
  return (
    <dl className={compact ? "details compact" : "details"}>
      {items.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
