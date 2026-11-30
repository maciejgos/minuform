export function GET() {
  return Response.json({
    openapi: "3.1.0",
    info: {
      title: "Minuform API",
      version: "1.0.0",
    },
    servers: [{ url: "/api/v1" }],
    paths: {},
    externalDocs: {
      description: "Proposed workspace API (draft)",
      url: "/api/v1/openapi/draft",
    },
  });
}
