import { AppShell } from "@minuform/ui";
import { requireWebAccount } from "../auth";
import { SignOut } from "../sign-out";

export default async function HistoryPage() {
  await requireWebAccount();
  return <AppShell projectsLink destination="history" headingAction={<SignOut />} />;
}
