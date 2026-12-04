import type { TimerDayResult, TimerResult } from "@minuform/contracts";
import { getTimerService, requestAccount, sameOrigin } from "../../../../../../auth";

type Context = { params: Promise<{ workspaceId: string; action?: string[] }> };

const statuses = {
  unauthenticated: 401, forbidden: 403, not_found: 404, validation: 400, stale_version: 409,
  idempotency_conflict: 409, active_timer: 409, invalid_transition: 409, clock_recovery: 409, overlap: 409, finalized: 409,
};

function response(result: TimerResult | TimerDayResult) {
  return Response.json(result, {
    status: "error" in result ? statuses[result.error.code] : 200,
    headers: { "Cache-Control": "no-store" },
  });
}

async function handle(request: Request, context: Context, write: boolean) {
  const [account, { workspaceId, action = [] }] = await Promise.all([requestAccount(request), context.params]);
  if (!account) return response({ error: { code: "unauthenticated", message: "Sign in to track time." } });
  if (write && account.kind === "web" && !sameOrigin(request)) {
    return response({ error: { code: "forbidden", message: "Origin is not allowed." } });
  }
  if (account.workspaceId !== workspaceId.toLowerCase() || action.length !== Number(write)) {
    return response({ error: { code: "not_found", message: "Timer endpoint not found." } });
  }
  const service = getTimerService();
  if (!write) {
    const query = new URL(request.url).searchParams;
    if (query.has("startMs") || query.has("endMs")) {
      const start = query.get("startMs");
      const end = query.get("endMs");
      const milliseconds = /^(0|[1-9]\d*)$/;
      return response(await service.readDay(account.userId, workspaceId, {
        startMs: start && milliseconds.test(start) ? Number(start) : NaN,
        endMs: end && milliseconds.test(end) ? Number(end) : NaN,
      }));
    }
    return response(await service.read(account.userId, workspaceId));
  }
  const body: unknown = await request.json().catch(() => undefined);
  const command = ["start", "pause", "resume", "stop", "switch"].includes(action[0]) && body && typeof body === "object" && !Array.isArray(body) ? { ...body, action: action[0] } : null;
  return response(await service.execute(account.userId, workspaceId, request.headers.get("idempotency-key") ?? "", command));
}

export function GET(request: Request, context: Context) {
  return handle(request, context, false);
}

export function POST(request: Request, context: Context) {
  return handle(request, context, true);
}
