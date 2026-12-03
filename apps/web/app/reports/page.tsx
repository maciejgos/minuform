import { AppShell } from "@minuform/ui";
import { requireOnboardedWebAccount } from "../auth";
import { SignOut } from "../sign-out";

export default async function ReportsPage() {
  await requireOnboardedWebAccount();
  return <AppShell projectsLink destination="reports" headingAction={<SignOut />} />;
}
