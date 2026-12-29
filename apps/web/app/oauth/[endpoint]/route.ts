import { cookies } from "next/headers";
import { issuerRequest } from "@minuform/server/agent-issuer";
import { authCookie, getDatabase } from "../../auth";

async function handle(request: Request, context: { params: Promise<{ endpoint: string }> }) {
  const { endpoint } = await context.params;
  const secret = endpoint === "authorize" ? (await cookies()).get(authCookie("session"))?.value : undefined;
  return issuerRequest(request, getDatabase(), endpoint, secret);
}

export { handle as GET, handle as POST };
