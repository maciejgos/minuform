import type { CatalogError } from "@minuform/contracts";
import { getCatalogService, requestAccount, sameOrigin } from "../../../../../auth";

type Context = { params: Promise<{ workspaceId: string }> };
const statuses: Record<CatalogError["code"], number> = {
  unauthenticated: 401, forbidden: 403, not_found: 404, validation: 400, stale_version: 409, idempotency_conflict: 409, onboarding_complete: 409,
};

function response(result: { error: CatalogError } | { records: unknown[] }) {
  return Response.json(result, {
    status: "error" in result ? statuses[result.error.code] : 200,
    headers: { "Cache-Control": "no-store" },
  });
}

async function handle(request: Request, context: Context, write: boolean) {
  const [account, { workspaceId }] = await Promise.all([requestAccount(request), context.params]);
  if (!account) return response({ error: { code: "unauthenticated", message: "Sign in to access Projects." } });
  if (write && account.kind === "web" && !sameOrigin(request)) {
    return response({ error: { code: "forbidden", message: "Origin is not allowed." } });
  }
  if (account.workspaceId !== workspaceId.toLowerCase()) {
    return response({ error: { code: "not_found", message: "Workspace not found." } });
  }
  const service = getCatalogService();
  if (!write) return response(await service.list(account.userId, workspaceId));
  const body: unknown = await request.json().catch(() => undefined);
  return response(await service.save(account.userId, workspaceId, request.headers.get("idempotency-key") ?? "", body));
}

export function GET(request: Request, context: Context) {
  return handle(request, context, false);
}

export function PUT(request: Request, context: Context) {
  return handle(request, context, true);
}
