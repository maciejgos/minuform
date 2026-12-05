import type { ApiError } from "@minuform/contracts";
import { getWorkspaceService, requestAccount, sameOrigin } from "../../../../auth";

type Context = { params: Promise<{ workspaceId: string }> };

function json(data: object, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

function error(code: Exclude<ApiError["code"], "stale_version">, message: string, status: number) {
  return json({ error: { code, message } }, status);
}

export async function GET(request: Request, context: Context) {
  const [account, { workspaceId }] = await Promise.all([requestAccount(request), context.params]);
  if (!account) return error("unauthenticated", "Sign in to access the workspace", 401);
  const workspace = await getWorkspaceService().get(account.userId, workspaceId);
  return workspace ? json({ workspace }) : error("not_found", "Workspace not found", 404);
}

export async function PATCH(request: Request, context: Context) {
  const [account, { workspaceId }] = await Promise.all([requestAccount(request), context.params]);
  if (!account) return error("unauthenticated", "Sign in to update the workspace", 401);
  if (account.kind === "web" && !sameOrigin(request)) return error("forbidden", "Origin is not allowed", 403);
  if (account.workspaceId !== workspaceId.toLowerCase()) return error("not_found", "Workspace not found", 404);

  const body: unknown = await request.json().catch(() => undefined);
  const idempotencyKey = request.headers.get("idempotency-key");
  if (!body || typeof body !== "object" || !("expectedVersion" in body) || typeof body.expectedVersion !== "number"
    || !("timeZone" in body) || typeof body.timeZone !== "string" || !idempotencyKey) {
    return error("validation", "Invalid workspace mutation", 400);
  }
  const preferredCurrency = "preferredCurrency" in body ? body.preferredCurrency : undefined;
  if (preferredCurrency != null && typeof preferredCurrency !== "string") {
    return error("validation", "Invalid preferred currency", 400);
  }
  const result = await getWorkspaceService().update(account.userId, workspaceId, {
    idempotencyKey, expectedVersion: body.expectedVersion, timeZone: body.timeZone, preferredCurrency,
  });
  if ("workspace" in result) return json(result);
  return json(result, result.error.code === "validation" ? 400 : result.error.code === "not_found" ? 404 : 409);
}
