import { AppShell } from "@minuform/ui";
import { requireWebAccount } from "../auth";
import { SignOut } from "../sign-out";

export default async function ReportsPage() {
  await requireWebAccount();
  return <AppShell projectsLink destination="reports" headingAction={<SignOut />} />;
}
