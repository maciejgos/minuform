import { AppShell } from "@minuform/ui";
import { requireWebAccount } from "../auth";
import { WebSettings } from "./settings";
import { SignOut } from "../sign-out";
import styles from "./settings-navigation.module.css";

export default async function SettingsPage() {
  const account = await requireWebAccount();
  return <AppShell destination="settings" projectsLink>
    <nav className={styles.navigation} aria-label="Workspace management">
      <a href="/projects">Manage projects</a>
      <a href="#settings-workspace">Workspace defaults</a>
    </nav>
    <WebSettings key={account.userId} {...account} signOut={<SignOut />} />
  </AppShell>;
}
