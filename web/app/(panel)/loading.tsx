export default function Loading() {
  return (
    <div className="loading-state" role="status" aria-live="polite">
      <div className="skeleton heading-skeleton" />
      <p>Cargando vista…</p>
      <div className="skeleton panel-skeleton" />
    </div>
  );
}
