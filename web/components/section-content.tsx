import Link from "next/link";
const content = {
  servicio: {
    title: "Servicio",
    subtitle: "Configuración efectiva del motor y perfiles operativos.",
    status: "Sin configurar",
    heading: "Prepara el servicio de inferencia",
    text: "Todavía no hay un motor ni un modelo configurados. Su disponibilidad y sus perfiles se verificarán con las primeras pruebas locales.",
    label: "Perfil efectivo",
    value: "Ninguno",
    next: "Después del arranque podrás consultar el modelo, el contexto y las señales verificadas del motor.",
  },
  experimentos: {
    title: "Experimentos",
    subtitle: "Cargas reproducibles y resultados del servicio real.",
    status: "Sin ejecuciones",
    heading: "Tu primer experimento empieza con una carga",
    text: "Aún no hay trazas preparadas ni ensayos registrados. Podrás elegir un intervalo, revisar sus exclusiones y seguir cada ejecución.",
    label: "Carga preparada",
    value: "Ninguna",
    next: "El inicio de experimentos estará disponible cuando el motor y el reproductor estén validados.",
  },
  gemelo: {
    title: "Gemelo",
    subtitle: "Validación, escenarios y decisiones basadas en mediciones.",
    status: "Pendiente de calibración",
    heading: "Las predicciones necesitan una referencia",
    text: "El gemelo todavía no tiene perfiles calibrados. Antes de comparar alternativas, necesita ensayos que delimiten dónde puede estimar el comportamiento del servicio.",
    label: "Perfiles calibrados",
    value: "Ninguno",
    next: "Un escenario calcula una estimación. Aplicar un perfil requerirá tu autorización explícita.",
  },
  actividad: {
    title: "Actividad",
    subtitle: "El recorrido de cada decisión sobre el servicio.",
    status: "Historial pendiente",
    heading: "Las decisiones tendrán su registro",
    text: "El registro de operaciones aún no está disponible. Aquí podrás consultar quién autorizó un cambio, sus fases y el resultado observado.",
    label: "Registro de operaciones",
    value: "No disponible",
    next: "Los cambios fallidos y sus motivos se conservarán junto con las operaciones completadas.",
  },
};
export const sections = ["resumen", ...Object.keys(content)];
export function SectionContent({ section }: { section: keyof typeof content }) {
  const item = content[section];
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">PLATAFORMA</p>
          <h1>{item.title}</h1>
          <p>{item.subtitle}</p>
        </div>
        <span className="badge neutral">{item.status}</span>
      </div>
      <section className="panel section-panel">
        <div className="section-label">
          {item.label}
          <strong>{item.value}</strong>
        </div>
        <div className="section-empty">
          <span className="empty-orbit" aria-hidden>
            ◎
          </span>
          <h2>{item.heading}</h2>
          <p>{item.text}</p>
          <Link href="/resumen" className="button secondary">
            Volver al resumen
          </Link>
        </div>
        <p className="section-note">{item.next}</p>
      </section>
    </>
  );
}
