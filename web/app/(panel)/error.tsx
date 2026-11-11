"use client";
export default function Error({ reset }: { reset: () => void }) {
  return (
    <section className="panel error-panel" role="alert">
      <h1>No se pudo cargar esta vista</h1>
      <p>Vuelve a intentarlo para consultar el estado.</p>
      <button className="button primary" onClick={reset}>
        Reintentar
      </button>
    </section>
  );
}
