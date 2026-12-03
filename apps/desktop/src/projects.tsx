import { invoke } from "@tauri-apps/api/core";
import { Projects } from "@minuform/ui/projects";
import { useCallback } from "react";
import type { CatalogTransport } from "@minuform/contracts";
import "@minuform/ui/projects.css";

export function useDesktopCatalog(workspaceId: string) {
  return useCallback<CatalogTransport>(request => invoke("catalog_request", { workspaceId, request }), [workspaceId]);
}

export function DesktopProjects({ workspaceId }: { workspaceId: string }) {
  const transport = useDesktopCatalog(workspaceId);
  return <Projects key={workspaceId} workspaceId={workspaceId} transport={transport} />;
}
