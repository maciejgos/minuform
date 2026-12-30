import { discovery } from "@minuform/server/agent-issuer";
export function GET(request: Request) { return discovery(request); }
