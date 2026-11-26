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
    <main className="centered">
      <section className="auth-card" aria-labelledby="login-heading">
        <p className="auth-brand">Inference Twin</p>
        <h1 id="login-heading">Iniciar sesión</h1>
        <p className="auth-lead">
          {params.reason === "session"
            ? "La sesión ha caducado. Vuelve a entrar."
            : "Acceso de operador."}
        </p>
        <LoginForm />
      </section>
    </main>
  );
}
