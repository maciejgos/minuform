import type { TimerResult } from "@minuform/contracts";
import { getTimerService, requestAccount, sameOrigin } from "../../../../../../auth";

type Context = { params: Promise<{ workspaceId: string; entryId?: string[] }> };

const statuses = {
  unauthenticated: 401, forbidden: 403, not_found: 404, validation: 400, stale_version: 409,
  idempotency_conflict: 409, active_timer: 409, invalid_transition: 409, clock_recovery: 409, overlap: 409, finalized: 409,
};

function response(result: TimerResult) {
  return Response.json(result, {
    status: "error" in result ? statuses[result.error.code] : 200,
    headers: { "Cache-Control": "no-store" },
  });
}

async function mutate(request: Request, context: Context, action: "add_entry" | "edit_entry" | "delete_entry") {
  const [account, { workspaceId, entryId = [] }] = await Promise.all([requestAccount(request), context.params]);
  if (!account) return response({ error: { code: "unauthenticated", message: "Sign in to manage time entries." } });
  if (account.kind === "web" && !sameOrigin(request)) {
    return response({ error: { code: "forbidden", message: "Origin is not allowed." } });
  }
  if (account.workspaceId !== workspaceId.toLowerCase() || entryId.length !== Number(action !== "add_entry")) {
    return response({ error: { code: "not_found", message: "Entry endpoint not found." } });
  }

  const body: unknown = await request.json().catch(() => undefined);
  const command = body && typeof body === "object" && !Array.isArray(body)
    ? { ...body, action, entryId: entryId[0] } : null;
  return response(await getTimerService().execute(account.userId, workspaceId, request.headers.get("idempotency-key") ?? "", command));
}

export function POST(request: Request, context: Context) {
  return mutate(request, context, "add_entry");
}

export function PATCH(request: Request, context: Context) {
  return mutate(request, context, "edit_entry");
}

export function DELETE(request: Request, context: Context) {
  return mutate(request, context, "delete_entry");
}
