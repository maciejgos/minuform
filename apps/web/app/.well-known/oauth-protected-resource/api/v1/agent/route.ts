import { metadata } from "@minuform/server/agent";
export function GET() { return metadata("/api/v1/agent"); }
