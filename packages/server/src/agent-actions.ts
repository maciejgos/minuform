import { agentPage, escapeHtml } from "./agent-page.ts";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { admit, agentConfig, digest, liveSession, registered, type Config } from "./agent-auth.ts";
import { validPilotScopes, writeScopes } from "./agent-pilot.ts";
import { catalogService } from "./catalog.ts";
import type { Database } from "./database.ts";
import { authService } from "./auth.ts";
import { boundedText } from "./agent-body.ts";
import { agentActions, agentGrants, sessions, workspaces } from "./schema.ts";
import { timerService } from "./timer.ts";

const requestId = z.uuid().transform(value => value.toLowerCase());
const name = z.string().trim().min(1).max(120);
export const actionTools = {
  create_client: [writeScopes.create_client, z.strictObject({ requestId, name }), "Prepare a client for approval in Minuform."],
  create_project: [writeScopes.create_project, z.strictObject({ requestId, name, clientId: requestId.nullable() }),
    "Prepare a non-billable project for approval in Minuform."],
  start_timer: [writeScopes.start_timer, z.strictObject({ requestId, projectId: requestId }),
    "Prepare to start a non-billable timer for the human's own work. Starts at approval."],
  stop_timer: [writeScopes.stop_timer, z.strictObject({ requestId, sessionId: requestId, version: z.int().min(1).max(2147483647) }),
    "Prepare to stop this exact non-billable timer and save its entry at approval."],
} as const;

export type Action = keyof typeof actionTools;
export function isAction(value: string): value is Action { return Object.hasOwn(actionTools, value); }
type Proposal = typeof agentActions.$inferSelect;
type Actor = { userId: string; workspaceId: string; grantId: string; expires: number; scopes: Set<string> };

export async function prepareAction(db: Database, config: Config, actor: Actor, action: Action, input: unknown) {
  if (!config.writes || actor.expires <= Date.now() || !actor.scopes.has(writeScopes[action])) return 403;
  const data = actionTools[action][1].safeParse(input).data;
  if (!data) return 400;
  const { requestId: id, ...args } = data;
  await db.delete(agentActions).where(and(eq(agentActions.grantId, actor.grantId), lt(agentActions.expiresAt, sql`now()`)));
  await db.insert(agentActions).values({ id, grantId: actor.grantId, action, args, expiresAt: new Date(Date.now() + 300_000) })
    .onConflictDoNothing();
  const [proposal] = await db.select().from(agentActions).where(eq(agentActions.id, id));
  if (!proposal || proposal.grantId !== actor.grantId || proposal.action !== action ||
      Object.keys(args).some(key => proposal.args[key] !== (args as Record<string, unknown>)[key]) ||
      proposal.expiresAt.getTime() <= Date.now()) return 409;
  return { prepared: true, approvalUrl: config.origin + "/agent/actions/" + id, ...(proposal.result && { result: proposal.result }) };
}

function boundProposal(db: Database, config: Config, id: string, sessionId: string) {
  return db.select({ proposal: agentActions, userId: sessions.userId, workspaceId: workspaces.id, scope: agentGrants.scope,
    sessionEnd: sessions.expiresAt, accessEnd: sessions.accessExpiresAt, grantEnd: agentGrants.expiresAt })
    .from(agentActions).innerJoin(agentGrants, eq(agentActions.grantId, agentGrants.id))
    .innerJoin(sessions, eq(agentGrants.sessionId, sessions.id)).innerJoin(workspaces, eq(workspaces.ownerId, sessions.userId))
    .where(and(eq(agentActions.id, id), eq(sessions.id, sessionId), registered(config), liveSession(),
      config.pilotUser ? eq(sessions.userId, config.pilotUser) : undefined,
      eq(agentGrants.resource, config.origin + "/mcp"), gt(agentGrants.expiresAt, sql`clock_timestamp()`),
      gt(agentActions.expiresAt, sql`clock_timestamp()`)));
}

function mayApprove(row: Awaited<ReturnType<typeof boundProposal>>[number]) {
  return isAction(row.proposal.action) && validPilotScopes(true, row.scope) && row.scope.includes(writeScopes[row.proposal.action]);
}

async function summary(db: Database, row: Awaited<ReturnType<typeof boundProposal>>[number]) {
  const { proposal: { action, args }, userId, workspaceId } = row;
  if (action === "create_client") return `Create client “${args.name}”.`;
  const catalog = await catalogService(db).list(userId, workspaceId);
  if ("error" in catalog) return;
  if (action === "create_project") {
    const client = catalog.records.find(item => item.kind === "client" && item.id === args.clientId && !item.archived);
    if (args.clientId !== null && (!client || client.kind !== "client")) return;
    return `Create non-billable project “${args.name}” ${client?.kind === "client" ? `for “${client.name}” (client ${client.id})` : "without a client"}.`;
  }
  const timer = await timerService(db).read(userId, workspaceId);
  if ("error" in timer) return;
  if (action === "start_timer") {
    const project = catalog.records.find(item => item.kind === "project" && item.id === args.projectId);
    if (project?.kind !== "project" || project.archived || project.billable || timer.active) return;
    return `Start a non-billable timer for your work on “${project.name}” (project ${project.id}) when you approve.`;
  }
  const active = timer.active;
  if (active && active.id === args.sessionId && active.version === args.version && !active.category.billable) {
    const project = catalog.records.find(item => item.kind === "project" && item.id === active.category.projectId);
    if (project?.kind !== "project") return;
    return `Stop your non-billable timer on “${project.name}” (project ${project.id}) and save the elapsed time when you approve.`;
  }
}

async function perform(db: Database, row: Awaited<ReturnType<typeof boundProposal>>[number]) {
  const { userId, workspaceId, proposal } = row;
  const { action, args, id } = proposal;
  if (action === "create_client" || action === "create_project") {
    const fields = action === "create_client" ? { kind: "client", name: args.name } :
      { kind: "project", name: args.name, clientId: args.clientId, description: "", rate: null, billable: false };
    const result = await catalogService(db).save(userId, workspaceId, id, { ...fields, id, expectedVersion: 0, archived: false }, true);
    return "error" in result ? { error: result.error.code } : { createdId: result.record.id };
  }
  const command = action === "start_timer" ? { action: "start", projectId: args.projectId, taskId: null, description: "" }
    : { action: "stop", sessionId: args.sessionId, expectedVersion: args.version };
  const result = await timerService(db).execute(userId, workspaceId, id, command, undefined, true);
  return "error" in result ? { error: result.error.code } :
    { sessionId: result.active?.id ?? null, entryId: result.entry?.id ?? null };
}

function confirmationFor(proposal: Proposal, details: string) {
  return digest(JSON.stringify([proposal.id, proposal.grantId, proposal.action, proposal.args,
    proposal.expiresAt.toISOString(), details]));
}

const actionTitle = {
  create_client: "Review client creation",
  create_project: "Review project creation",
  start_timer: "Review timer start",
  stop_timer: "Review timer stop",
} as const;

function page(text: string, status: number, review?: { title: string; confirmation: string }) {
  if (review) return agentPage("action", review.title, `<p>${escapeHtml(text)}</p>
    <p class="muted">Approve in this Minuform session while the request is still open. Requests expire within five minutes.</p>
    <form method="post"><input type="hidden" name="confirmation" value="${review.confirmation}">
      <a class="button" href="/">Leave without approving</a>
      <button class="primary" name="decision" value="approve">Approve action</button>
    </form>`, status);
  const title = status === 200 ? "Approval result" : "Approval unavailable";
  return agentPage("action", title, `<p>${escapeHtml(text)}</p>`, status);
}

export async function reviewAction(request: Request, getDatabase: () => Database, id: string, webSecret?: string) {
  const config = agentConfig(process.env, request);
  if (!config?.writes || !requestId.safeParse(id).success) return page("Action unavailable.", 404);
  if (!webSecret) return page("Open the link in the Minuform session that approved the connection.", 401);
  if (request.method !== "GET" && (request.method !== "POST" || request.headers.get("origin") !== config.origin)) {
    return page("Action denied.", 403);
  }
  try {
    const db = getDatabase();
    if (!await admit(db, request)) return page("Try again later.", 429);
    const session = await authService(db).authenticatedSession(webSecret, "web");
    if (!session) return page("Open the link in the Minuform session that approved the connection.", 401);
    const { sessionId } = session;
    if (request.method === "GET") {
      const [row] = await boundProposal(db, config, id, sessionId);
      if (!row || !mayApprove(row)) return page("Action expired or unavailable.", 404);
      if (row.proposal.result) return page("This approval has already been processed.", 200);
      const details = await summary(db, row);
      return details ? page(details, 200, { title: actionTitle[row.proposal.action as keyof typeof actionTitle], confirmation: confirmationFor(row.proposal, details) }) : page("Current Minuform state does not allow this action.", 409);
    }
    if (request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded") return page("Action denied.", 403);
    const form = new URLSearchParams(await boundedText(request) ?? "");
    if (form.size !== 2 || form.get("decision") !== "approve") return page("Action denied.", 403);
    return await db.transaction(async tx => {
      // Match account and catalog lock order before locking the authorization rows.
      await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, session.workspaceId)).for("update");
      const [pending] = await boundProposal(tx, config, id, sessionId);
      if (!pending || !mayApprove(pending)) return page("Action expired or unavailable.", 404);
      // Grant revocation cascades into proposals, so take the grant lock first.
      const [lockedGrant] = await tx.select({ id: agentGrants.id }).from(agentGrants)
        .where(eq(agentGrants.id, pending.proposal.grantId)).for("update");
      if (!lockedGrant) return page("Action expired or unavailable.", 404);
      const [row] = await boundProposal(tx, config, id, sessionId).for("update", { of: [agentActions, sessions] });
      if (!row || row.proposal.grantId !== lockedGrant.id || !mayApprove(row)) return page("Action expired or unavailable.", 404);
      if (row.proposal.result) return page("This approval has already been processed.", 200);
      const now = Date.now();
      if (Math.min(row.proposal.expiresAt.getTime(), row.sessionEnd.getTime(), row.accessEnd.getTime(), row.grantEnd.getTime()) <= now) {
        return page("Action expired or unavailable.", 404);
      }
      const details = await summary(tx, row);
      if (!details || form.get("confirmation") !== confirmationFor(row.proposal, details)) {
        return page("Minuform state changed. Reload and review before approving.", 409);
      }
      const result = await perform(tx, row);
      await tx.update(agentActions).set({ result }).where(eq(agentActions.id, id));
      return "error" in result ? page("Action could not be completed. Review Minuform before trying again.", 409)
        : page("Action completed. Return to ChatGPT or view the result in Minuform.", 200);
    });
  } catch { return page("Action temporarily unavailable.", 503); }
}
