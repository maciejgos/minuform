import { getSyncService, requestAccount, sameOrigin } from "../../../../../../auth";

type Context = { params: Promise<{ workspaceId: string; action: string }> };
const response = (result: unknown, status = 200) =>
  Response.json(result, { status, headers: { "Cache-Control": "no-store" } });
const error = (code: string, message: string, status: number) => response({ error: { code, message } }, status);
const missing = () => error("not_found", "Sync endpoint not found.", 404);

async function handle(request: Request, context: Context, write: boolean) {
  const [account, params] = await Promise.all([requestAccount(request), context.params]);
  if (!account) return error("unauthenticated", "Sign in to sync.", 401);
  if (account.workspaceId !== params.workspaceId.toLowerCase()) return missing();
  const service = getSyncService();
  const { workspaceId } = account;
  if (write && params.action === "push") {
    if (account.kind === "web" && !sameOrigin(request)) return error("forbidden", "Origin is not allowed.", 403);
    return response(await service.push(account.userId, workspaceId, await request.json().catch(() => undefined)));
  }
  if (!write && params.action === "bootstrap") {
    const snapshot = await service.bootstrap(account.userId, workspaceId);
    return snapshot ? response(snapshot) : missing();
  }
  if (!write && params.action === "pull") {
    const page = await service.pull(account.userId, workspaceId, new URL(request.url).searchParams.get("cursor") ?? "");
    if (page === "cursor_expired") return error(page, "Refresh the workspace snapshot.", 409);
    return page ? response(page) : missing();
  }
  return missing();
}

export function GET(request: Request, context: Context) {
  return handle(request, context, false);
}

export function POST(request: Request, context: Context) {
  return handle(request, context, true);
}
