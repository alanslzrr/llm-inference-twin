import { LiveService } from "../../../components/live-service";
import { ActivityView } from "../../../components/activity";
import { notFound } from "next/navigation";
import { requireOperator } from "../../../lib/access";
import { Experiments } from "../../../components/experiments";
import { Overview } from "../../../components/overview";
import { SectionContent } from "../../../components/section-content";
export default async function Section({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  await requireOperator();
  const { section } = await params;
  if (
    !["resumen", "servicio", "experimentos", "gemelo", "actividad"].includes(
      section,
    )
  )
    notFound();
  if (section === "experimentos") return <Experiments />;
  if (section === "servicio") return <LiveService full />;
  if (section === "actividad") return <ActivityView />;
  if (section === "resumen") return <Overview />;
  return <SectionContent />;
}
