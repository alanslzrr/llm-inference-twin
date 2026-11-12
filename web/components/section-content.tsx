"use client";
import Link from "next/link";
import { useContextLink } from "../lib/observation";
export function SectionContent() {
  const link = useContextLink();
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">MODELO EMPÍRICO</p>
          <h1>Gemelo</h1>
          <p>Validación, escenarios y decisiones basadas en mediciones.</p>
        </div>
        <span className="badge neutral">Pendiente de calibración</span>
      </div>
      <section className="panel section-panel">
        <div className="section-label">
          Perfiles calibrados<strong>Ninguno</strong>
        </div>
        <div className="section-empty">
          <span className="empty-orbit" aria-hidden>
            ◎
          </span>
          <h2>Las predicciones necesitan una referencia</h2>
          <p>
            Los perfiles son aptos para ensayos de piloto. La campaña CP-08 debe
            delimitar el dominio válido antes de comparar alternativas. Los
            resultados observados todavía no constituyen predicciones.
          </p>
          <Link href={link("/resumen")} className="button secondary">
            Volver al resumen
          </Link>
        </div>
        <p className="section-note">
          Un escenario calcula una estimación. Aplicar un perfil requerirá tu
          autorización explícita.
        </p>
      </section>
    </>
  );
}
