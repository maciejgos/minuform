import { agentRequest } from "@minuform/server/agent";
import { getDatabase } from "../auth";
export function POST(request: Request) {
  return agentRequest(request, getDatabase, "/mcp");
}
