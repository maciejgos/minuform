import specification from "@minuform/contracts/openapi.json";

export function GET() {
  return Response.json(specification);
}
