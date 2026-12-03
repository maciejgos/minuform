import { invoke } from "@tauri-apps/api/core";
import { Projects } from "@minuform/ui/projects";
import type { CatalogTransport } from "@minuform/contracts";
import "@minuform/ui/projects.css";

const transport: CatalogTransport = request => invoke("catalog_request", { request });

export function DesktopProjects({ workspaceId }: { workspaceId: string }) {
  return <Projects key={workspaceId} workspaceId={workspaceId} transport={transport} />;
}
