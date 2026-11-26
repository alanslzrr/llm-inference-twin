import type { CSSProperties } from "react";
import styles from "./skeleton.module.css";

export function Skeleton({ label, lines }: { label: string; lines: number }) {
  // Each block pulses a beat after the one above it, so the wait reads as one calm wave.
  return (
    <div
      data-ui=""
      className={styles.root}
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
