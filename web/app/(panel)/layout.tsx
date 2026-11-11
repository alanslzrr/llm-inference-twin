import { requireOperator } from "../../lib/access";
import { Shell } from "../../components/shell";
export const dynamic = "force-dynamic";
export default async function PanelLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireOperator();
  return <Shell user={user}>{children}</Shell>;
}
