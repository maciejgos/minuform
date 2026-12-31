import { z } from "zod";
import type { TimerEntry } from "@minuform/contracts";
import { reportLedger, reportReadWindows, summarizeReport } from "@minuform/domain/report";
import { reportCsv } from "@minuform/domain/report-csv";
import { entrySegments } from "@minuform/domain/entry";
import type { Database } from "./database.ts";
import { catalogService } from "./catalog.ts";
import { timerService } from "./timer.ts";
import { trackableProjects } from "./agent-projects.ts";

const empty = z.strictObject({});
const period = z.strictObject({ from: z.iso.date(), through: z.iso.date() });
const proposal = z.strictObject({
  projectId: z.uuid(), description: z.string().max(4000), startMs: z.int().nonnegative(), endMs: z.int().nonnegative(),
});

export const operations = {
  list_trackable_projects: ["projects:read", empty, "List projects eligible for new work."],
  list_clients: ["clients:read", empty, "List current clients."],
  read_timer: ["timer:read", empty, "Read active project and elapsed milliseconds."],
  list_entries: ["entries:read", period, "List time entries intersecting up to 31 local dates, inclusive."],
  propose_entry: ["entries:propose", proposal, "Suggest a draft only. Review and save manually in Minuform."],
  summarize_report: ["reports:read", period, "Summarize up to 31 local dates, inclusive. Amounts in minor units."],
  export_csv: ["csv:read", period, "Export detailed billing CSV including descriptions and rates for up to 31 local dates."],
} as const;
export type Operation = keyof typeof operations;

export async function runOperation(db: Database, grant: {
  userId: string; workspaceId: string; scopes: Set<string>; expires: number;
}, name: Operation, input: unknown) {
  if (grant.expires <= Date.now() || !grant.scopes.has(operations[name][0])) return 403;
  const { userId, workspaceId } = grant;
  const timer = timerService(db);
  const catalog = catalogService(db);
  if (name === "read_timer") {
    if (!empty.safeParse(input).success) return 400;
    const result = await timer.read(userId, workspaceId);
    if ("error" in result) return 403;
    return { active: result.active && { projectId: result.active.category.projectId, sessionId: result.active.id, version: result.active.version, elapsedMs: result.elapsedMs,
      paused: result.active.journal.openSinceMs === null } };
  }
  if (name === "propose_entry") {
    const draft = proposal.safeParse(input).data;
    if (!draft || !entrySegments(undefined, draft.startMs, draft.endMs) || draft.endMs > Date.now() ||
        !await catalog.workCategory(userId, workspaceId, draft.startMs, draft.projectId, null)) return 400;
    return { draft, requiresHumanApproval: true, saved: false };
  }
  const records = await catalog.list(userId, workspaceId);
  if ("error" in records) return 403;
  if (name === "list_trackable_projects" || name === "list_clients") {
    if (!empty.safeParse(input).success) return 400;
    if (name === "list_trackable_projects") return trackableProjects(records.records);
    return { clients: records.records.flatMap(c => c.kind === "client" && !c.archived ? [{ id: c.id, name: c.name }] : []) };
  }
  const range = period.safeParse(input).data;
  if (!range || range.from < "1970-01-01" || range.from > range.through ||
    Date.parse(range.through) - Date.parse(range.from) > 30 * 86400000) return 400;
  const entries = new Map<string, TimerEntry>();
  for (const window of reportReadWindows(range)) {
    const result = await timer.readDay(userId, workspaceId, window);
    if ("error" in result) return 403;
    for (const entry of result.entries) entries.set(entry.id, entry);
  }
  const rows = reportLedger([...entries.values()], { ...range, projectId: "", clientId: "" }, records.timeZone ?? "UTC");
  if (name === "list_entries") {
    return { entries: rows.map(({ date, startMs, endMs, projectId, entry }) =>
      ({ date, startMs, endMs, projectId, id: entry.id, description: entry.category.description })) };
  }
  if (name === "export_csv") {
    const names = new Map(records.records.flatMap(r => "name" in r ? [[r.id, r.name] as const] : []));
    return { csv: reportCsv(rows, names, records.timeZone ?? "UTC") };
  }
  const { trackedMs, billableMs, unratedMs, amounts } = summarizeReport(rows);
  return { trackedMs, billableMs, unratedMs, amounts: Object.fromEntries([...amounts].map(([k, v]) => [k, String(v)])) };
}
