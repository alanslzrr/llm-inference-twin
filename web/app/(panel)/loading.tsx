import {
  SkeletonBlock,
  SkeletonCard,
  SkeletonTable,
} from "../../components/ui/skeleton";
import { Surface } from "../../components/ui/surface";

export default function Loading() {
  return (
    <div
      className="stack"
      style={{ gap: "var(--space-6)" }}
      role="status"
      aria-label="Cargando vista"
      aria-busy="true"
    >
      <div className="page-header" aria-hidden="true">
        <SkeletonBlock width="12rem" height="2.25rem" index={0} />
        <SkeletonBlock
          width="11rem"
          height="var(--control-height-sm)"
          index={1}
        />
      </div>
      <div className="status-bar" aria-hidden="true">
        <SkeletonBlock width="8.5rem" height="1.5rem" index={1} />
        <SkeletonBlock width="14rem" height="1rem" index={2} />
      </div>
      <div className="signal-layout" aria-hidden="true">
        <div className="signal-cards">
          <SkeletonCard index={0} />
          <SkeletonCard index={1} />
        </div>
        <SkeletonCard index={2} />
      </div>
      <Surface className="panel" aria-hidden="true">
        <SkeletonBlock width="10rem" height="1.5rem" index={2} />
        <SkeletonTable rows={5} columns={4} minHeight={280} />
      </Surface>
    </div>
  );
}
