import { Service } from "../../../components/service";
import { ActivityView } from "../../../components/activity";
import { notFound } from "next/navigation";
import { requireOperator } from "../../../lib/access";
import { Experiments } from "../../../components/experiments";
import { Overview } from "../../../components/overview";
import { Twin } from "../../../components/twin";
import { Flow } from "../../../components/flow";
export default async function Section({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  await requireOperator();
  const { section } = await params;
  if (
    ![
      "resumen",
      "servicio",
      "flujo",
      "experimentos",
      "gemelo",
      "actividad",
    ].includes(section)
  )
    notFound();
  if (section === "experimentos") return <Experiments />;
  if (section === "servicio") return <Service />;
  if (section === "actividad") return <ActivityView />;
  if (section === "resumen") return <Overview />;
  if (section === "flujo") return <Flow />;
  return <Twin />;
}
