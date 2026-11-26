import { redirect } from "next/navigation";
import { access } from "../../lib/access";
import { Logout } from "../../components/logout";
export const dynamic = "force-dynamic";
export default async function Denied() {
  const result = await access();
  if (result.status === 401) redirect("/acceso");
  if (result.status === 200) redirect("/resumen");
  return (
    <main className="centered">
      <section className="auth-card" aria-labelledby="denied-heading">
        <p className="auth-brand">Inference Twin</p>
        <h1 id="denied-heading">Sin permiso</h1>
        <p className="auth-lead">
          Esta cuenta no puede operar el servicio. Entra con una cuenta de
          operador.
        </p>
        <Logout labelled />
      </section>
    </main>
  );
}
