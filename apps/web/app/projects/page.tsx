import { AppShell } from "@minuform/ui";
import "@minuform/ui/projects.css";
import { requireOnboardedWebAccount } from "../auth";
import { WebProjects } from "./projects";

export default async function ProjectsPage() {
  const { workspaceId } = await requireOnboardedWebAccount();
  return <AppShell destination="projects" projectsLink>
    <WebProjects workspaceId={workspaceId} />
  </AppShell>;
}
