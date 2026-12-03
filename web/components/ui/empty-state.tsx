import type { ReactNode } from "react";
import { Folder } from "lucide-react";
import styles from "./empty-state.module.css";

export function EmptyState({
  title,
  description,
  action,
  animate = true,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  animate?: boolean;
}) {
  return (
    <section
      data-ui=""
      className={styles.root}
      data-static={!animate || undefined}
    >
      <div className={styles.icon} aria-hidden="true">
        <Folder width={24} height={24} strokeWidth={1.5} />
      </div>
      <h3 data-ui-heading="">{title}</h3>
      <p>{description}</p>
      {action && <div className={styles.action}>{action}</div>}
    </section>
  );
}
