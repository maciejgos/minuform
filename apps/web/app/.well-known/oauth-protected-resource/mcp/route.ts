import { metadata } from "@minuform/server/agent";
export function GET(request: Request) { return metadata("/mcp", request); }
