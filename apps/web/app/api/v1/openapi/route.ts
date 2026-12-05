import sync from "@minuform/contracts/sync-openapi";

import timer from "@minuform/contracts/timer-openapi";
import catalog from "@minuform/contracts/catalog.openapi.json";
import workspace from "@minuform/contracts/openapi.json";

export function GET() {
  return Response.json({
    openapi: "3.1.0",
    info: {
      title: "Minuform API",
      version: "1.0.0",
    },
    servers: [{ url: "/api/v1" }],
    paths: { ...workspace.paths, ...catalog.paths, ...timer.paths, ...sync.paths },
    components: {
      ...workspace.components,
      responses: { ...workspace.components.responses, ...catalog.responses, ...timer.responses },
      schemas: { ...workspace.components.schemas, ...catalog.schemas, ...timer.schemas, ...sync.schemas },
    },
    security: [{ webSession: [] }, { desktopSession: [] }],
    externalDocs: {
      description: "Original workspace API draft",
      url: "/api/v1/openapi/draft",
    },
  });
}
