"use client";

import { Projects } from "@minuform/ui/projects";
import type { CatalogTransport } from "@minuform/contracts";
import { useCallback } from "react";

export function useWebCatalog(workspaceId: string) {
  return useCallback<CatalogTransport>(async request => {
    const response = await fetch(`/api/v1/workspaces/${workspaceId}/catalog`, request.method === "GET"
      ? { cache: "no-store" }
      : { method: "PUT", headers: { "content-type": "application/json", "idempotency-key": request.key }, body: JSON.stringify(request.body) });
    return response.json();
  }, [workspaceId]);
}

export function WebProjects({ workspaceId }: { workspaceId: string }) {
  const transport = useWebCatalog(workspaceId);
  return <Projects key={workspaceId} transport={transport} workspaceId={workspaceId} />;
}
