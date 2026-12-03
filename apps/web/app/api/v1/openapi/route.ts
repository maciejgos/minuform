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
    paths: { ...workspace.paths, ...catalog.paths },
    components: {
      ...workspace.components,
      responses: { ...workspace.components.responses, ...catalog.responses },
      schemas: { ...workspace.components.schemas, ...catalog.schemas },
    },
    security: [{ webSession: [] }, { desktopSession: [] }],
    externalDocs: {
      description: "Original workspace API draft",
      url: "/api/v1/openapi/draft",
    },
  });
}
