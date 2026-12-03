import { AppShell } from "@minuform/ui";
import "@minuform/ui/projects.css";
import { requireOnboardedWebAccount } from "../auth";
import { SignOut } from "../sign-out";
import { WebProjects } from "./projects";

export default async function ProjectsPage() {
  const { workspaceId } = await requireOnboardedWebAccount();
  return <AppShell destination="projects" projectsLink headingAction={<SignOut />}>
    <WebProjects workspaceId={workspaceId} />
  </AppShell>;
}
