import { SquaresFour } from "@phosphor-icons/react/dist/ssr";
import { redirect } from "next/navigation";
import { access } from "../../lib/access";
import { LoginForm } from "../../components/login-form";
export const dynamic = "force-dynamic";
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string }>;
}) {
  const state = await access();
  if (state.status === 200) redirect("/resumen");
  if (state.status === 403) redirect("/sin-permiso");
  const params = await searchParams;
  return (
    <main className="login-layout">
      <section className="login-story">
        <div className="brand">
          <span className="brand-mark">
            <SquaresFour size={23} weight="fill" aria-hidden />
          </span>
          <span>
            Inference Twin<small>LABORATORIO LOCAL</small>
          </span>
        </div>
        <div className="login-story-copy">
          <span className="story-rule" />
          <p className="eyebrow">OBSERVAR. COMPRENDER. DECIDIR.</p>
          <p className="story-title">
            Cada decisión,
            <br />
            con una referencia.
          </p>
          <p>
            Un espacio para observar tu servicio de inferencia, comparar
            alternativas y comprobar el efecto de tus decisiones.
          </p>
          <div className="story-flow" aria-label="Ciclo del gemelo">
            <span>Observar</span>
            <i aria-hidden>→</i>
            <span>Predecir</span>
            <i aria-hidden>→</i>
            <span>Autorizar</span>
          </div>
        </div>
        <p className="story-footer">LLM Inference Twin · Servicio local</p>
      </section>
      <section className="login-side" aria-labelledby="login-heading">
        <div className="login-box">
          <span className="badge neutral">ACCESO DE OPERADOR</span>
          <h1 id="login-heading">Bienvenido al laboratorio</h1>
          <p className="login-description">
            Inicia sesión para acceder a tu espacio de trabajo.
          </p>
          {params.reason === "session" && (
            <p role="status" className="session-notice">
              Inicia sesión para continuar. Si tu sesión ha caducado, vuelve a
              identificarte.
            </p>
          )}
          <LoginForm />
        </div>
        <p className="login-footnote">
          Las operaciones sobre el servicio requieren tu autorización.
        </p>
      </section>
    </main>
  );
}
