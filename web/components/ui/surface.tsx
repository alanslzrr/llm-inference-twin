import type { HTMLAttributes } from "react";
import styles from "./surface.module.css";

/** Flat card: surface background, one-pixel edge, panel radius and responsive padding. */
export function Surface({
  className = "",
  ...props
}: HTMLAttributes<HTMLElement>) {
  return <section {...props} className={`${styles.surface} ${className}`} />;
}
