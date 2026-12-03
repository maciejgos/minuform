import { AppShell } from "@minuform/ui";
import { requireOnboardedWebAccount } from "../auth";
import { SignOut } from "../sign-out";

export default async function HistoryPage() {
  await requireOnboardedWebAccount();
  return <AppShell projectsLink destination="history" headingAction={<SignOut />} />;
}
