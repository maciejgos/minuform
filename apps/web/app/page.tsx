import { AppShell } from "@minuform/ui";
import { requireWebAccount } from "./auth";
import { SignOut } from "./sign-out";

export default async function TodayPage() {
  await requireWebAccount();
  return <AppShell projectsLink destination="today" headingAction={<SignOut />} />;
}
