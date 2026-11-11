import { redirect } from "next/navigation";
import { access } from "../../lib/access";
import { Logout } from "../../components/logout";
export const dynamic = "force-dynamic";
export default async function Denied() {
  const result = await access();
  if (result.status === 401) redirect("/acceso");
  if (result.status === 200) redirect("/resumen");
  return (
    <main className="denied-page">
      <section className="panel">
        <span className="badge warning">ACCESO RESTRINGIDO</span>
        <h1>Esta cuenta no tiene permiso</h1>
        <p>
          Tu sesión es válida, pero la cuenta no está autorizada para operar
          este servicio. Contacta con quien administra el equipo o entra con
          otra cuenta.
        </p>
        <Logout />
      </section>
    </main>
  );
}
