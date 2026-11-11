import { notFound } from "next/navigation";
import { requireOperator } from "../../../lib/access";
import { Overview } from "../../../components/overview";
import { SectionContent, sections } from "../../../components/section-content";
export default async function Section({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  await requireOperator();
  const { section } = await params;
  if (!sections.includes(section)) notFound();
  if (section === "resumen") return <Overview />;
  return (
    <SectionContent
      section={section as "servicio" | "experimentos" | "gemelo" | "actividad"}
    />
  );
}
