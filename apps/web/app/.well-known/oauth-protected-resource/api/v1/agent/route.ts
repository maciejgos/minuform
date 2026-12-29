import { metadata } from "@minuform/server/agent";
export function GET(request: Request) { return metadata("/api/v1/agent", request); }
