import { agentRequest } from "@minuform/server/agent";
import { getDatabase } from "../../../../auth";
export async function POST(request: Request, context: { params: Promise<{ operation: string }> }) {
  return agentRequest(request, getDatabase, "/api/v1/agent", (await context.params).operation);
}
