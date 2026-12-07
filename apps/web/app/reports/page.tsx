import { AppShell } from "@minuform/ui";
import { requireOnboardedWebAccount } from "../auth";

export default async function ReportsPage() {
  await requireOnboardedWebAccount();
  return <AppShell projectsLink destination="reports" />;
}
