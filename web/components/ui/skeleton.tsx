import type { CSSProperties } from "react";
import styles from "./skeleton.module.css";

function cssSize(value: number | string | undefined) {
  return typeof value === "number" ? `${value}px` : value;
}

export function Skeleton({
  label,
  lines,
  minHeight,
  className,
}: {
  label: string;
  lines: number;
  minHeight?: number | string;
  className?: string;
}) {
  // Each block pulses a beat after the one above it, so the wait reads as one calm wave.
  return (
    <div
      data-ui=""
      className={[styles.root, className].filter(Boolean).join(" ")}
      style={
        minHeight !== undefined ? { minHeight: cssSize(minHeight) } : undefined
      }
      role="status"
      aria-label={label}
      aria-busy="true"
    >
      <span className={styles.lines} aria-hidden="true">
        {Array.from({ length: lines }, (_, index) => (
          <span
            className={styles.line}
            style={{ "--index": index } as CSSProperties}
            key={index}
          />
        ))}
      </span>
    </div>
  );
}

export function SkeletonBlock({
  width = "100%",
  height = "var(--space-3)",
  radius,
  index = 0,
  className,
}: {
  width?: number | string;
  height?: number | string;
  radius?: string;
  index?: number;
  className?: string;
}) {
  return (
    <span
      className={[styles.block, className].filter(Boolean).join(" ")}
      style={
        {
          width: cssSize(width),
          height: cssSize(height),
          borderRadius: radius,
          "--index": index,
        } as CSSProperties
      }
      aria-hidden="true"
    />
  );
}

/** Matches MetricCard footprint so async telemetry never pushes content below it. */
export function SkeletonCard({ index = 0 }: { index?: number }) {
  return (
    <div className={styles.card} aria-hidden="true">
      <SkeletonBlock width="42%" height="0.875rem" index={index} />
      <SkeletonBlock width="38%" height="2.25rem" index={index + 1} />
      <SkeletonBlock width="68%" height="0.875rem" index={index + 2} />
    </div>
  );
}

/** Matches Details (stacked or compact) rows while an object is loading. */
export function SkeletonDetails({
  rows = 5,
  compact = false,
  label,
}: {
  rows?: number;
  compact?: boolean;
  label?: string;
}) {
  const statusProps = label
    ? { role: "status" as const, "aria-label": label, "aria-busy": true }
    : { "aria-hidden": true as const };
  return (
    <div className={compact ? "details compact" : "details"} {...statusProps}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden="true">
          <SkeletonBlock
            width={compact ? "52%" : "28%"}
            height="0.875rem"
            index={i}
          />
          <SkeletonBlock
            width={compact ? "78%" : "36%"}
            height="0.875rem"
            index={i + 1}
          />
        </div>
      ))}
    </div>
  );
}

/** Matches DataTable chrome and row cadence so pagers and following sections stay put. */
export function SkeletonTable({
  label,
  rows = 5,
  columns = 4,
  minHeight,
}: {
  label?: string;
  rows?: number;
  columns?: number;
  minHeight?: number | string;
}) {
  const statusProps = label
    ? { role: "status" as const, "aria-label": label, "aria-busy": true }
    : { "aria-hidden": true as const };
  return (
    <div
      data-ui=""
      className={styles.table}
      style={
        {
          "--cols": columns,
          minHeight: cssSize(minHeight),
        } as CSSProperties
      }
      {...statusProps}
    >
      <div className={styles.tableHead} aria-hidden="true">
        {Array.from({ length: columns }, (_, c) => (
          <SkeletonBlock
            key={c}
            width={c === 0 ? "56%" : "68%"}
            height="0.75rem"
            index={c}
          />
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div className={styles.tableRow} key={r} aria-hidden="true">
          {Array.from({ length: columns }, (_, c) => (
            <SkeletonBlock
              key={c}
              width={c === 0 ? "72%" : c === columns - 1 ? "48%" : "62%"}
              height="0.875rem"
              index={r + c}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
