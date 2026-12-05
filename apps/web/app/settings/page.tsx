import { AppShell } from "@minuform/ui";
import { requireWebAccount } from "../auth";
import { WebSettings } from "./settings";
import { SignOut } from "../sign-out";

export default async function SettingsPage() {
  const account = await requireWebAccount();
  return <AppShell destination="settings" projectsLink>
    <WebSettings key={account.userId} {...account} signOut={<SignOut />} />
  </AppShell>;
}
