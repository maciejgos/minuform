import type { CatalogRecord } from "@minuform/contracts";
import { catalogAt, trackableProject } from "@minuform/domain/catalog";

export function trackableProjects(records: CatalogRecord[]) {
  const current = catalogAt(records);
  return { projects: records.flatMap(project => {
    if (project.kind !== "project" || !trackableProject(current, project.id)) return [];
    const client = project.clientId && current.get(project.clientId);
    return [{ id: project.id, name: project.name,
      ...(client && client.kind === "client" && { clientName: client.name }) }];
  }) };
}
