import { reviewAction } from "@minuform/server/agent-actions";
import { authCookie, getDatabase } from "../../../auth";
import { cookies } from "next/headers";

async function handle(request: Request, context: { params: Promise<{ id: string }> }) {
  const secret = (await cookies()).get(authCookie("session"))?.value;
  return reviewAction(request, getDatabase, (await context.params).id, secret);
}

export { handle as GET, handle as POST };
