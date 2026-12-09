import { randomUUID } from "node:crypto";
import { and, eq, ne, sql, type SQL } from "drizzle-orm";
import type { EntryCommand, TimerEntry, TimerSession } from "@minuform/contracts";
import { resolveHistoricalRate, resolveWorkCategory, sameRate } from "@minuform/domain/catalog";
import { entrySegments, workOverlaps } from "@minuform/domain/entry";
import { catalogHistory } from "./catalog.ts";
import type { Database } from "./database.ts";
import { timerEntries } from "./schema.ts";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export async function mutateEntry(tx: Transaction, entryScope: SQL | undefined,
  workspaceId: string, userId: string, command: EntryCommand, active: TimerSession | null, now: number, entryId?: string, expectedRate?: TimerEntry["category"]["rate"]) {
  const fail = <T extends "validation" | "overlap" | "stale_version" | "not_found" | "finalized">(code: T, message: string) =>
    ({ error: { code, message } });
  const [existing] = command.action === "add_entry" ? [] : await tx.select({ entry: timerEntries.entry })
    .from(timerEntries).where(and(entryScope, eq(timerEntries.id, command.entryId)));
  const prior = existing?.entry;
  if (command.action !== "add_entry") {
    if (!prior) return fail("not_found", "This entry is no longer available.");
    if (prior.deleted) return { error: { code: "not_found" as const, message: "This entry was deleted.", current: prior } };
    if (prior.finalized) return { error: { code: "finalized" as const, message: "This entry is finalized.", current: prior } };
    if (prior.version !== command.expectedVersion) return { error: { code: "stale_version" as const, message: "This entry changed. Review the current version.", current: prior } };
  }
  if (command.action === "delete_entry" && prior) {
    const entry = { ...prior, version: prior.version + 1, deleted: true };
    await tx.update(timerEntries).set({ entry }).where(and(entryScope, eq(timerEntries.id, entry.id)));
    return { entry };
  }
  if (command.action === "delete_entry") return fail("not_found", "This entry is no longer available.");

  const { startMs, endMs, projectId, taskId, description, billable } = command;
  const segments = entrySegments(prior?.segments, startMs, endMs);
  if (endMs > now && endMs !== prior?.segments.at(-1)?.endMs) {
    return fail("validation", "End can’t be in the future.");
  }
  if (!segments) return fail("validation", "Check the start and end times.");
  if (active && workOverlaps(segments, active.journal.segments, active.journal.openSinceMs)) {
    return fail("overlap", "This entry overlaps the active timer.");
  }
  const intervals = segments.filter(segment => segment.endMs > segment.startMs).map(segment => sql`(
    (part->>'startMs')::bigint < ${segment.endMs} and (part->>'endMs')::bigint > ${segment.startMs}
  )`);
  if (intervals.length) {
    const [conflict] = await tx.select({ id: timerEntries.id }).from(timerEntries).where(and(
      entryScope, prior && ne(timerEntries.id, prior.id), sql`(${timerEntries.entry}->>'deleted') is distinct from 'true'`,
      sql`exists (
        select 1 from jsonb_array_elements(${timerEntries.entry}->'segments') as part
        where (part->>'startMs')::bigint < (part->>'endMs')::bigint and (${sql.join(intervals, sql` or `)})
      )`,
    )).limit(1);
    if (conflict) return fail("overlap", "This entry overlaps completed work.");
  }

  const sameProject = prior?.category.projectId === projectId;
  const sameAssignment = sameProject && prior?.category.taskId === taskId;
  let category = prior?.category;
  const validateAssignment = !sameAssignment || startMs !== prior?.segments[0]?.startMs;
  const reprice = command.action === "edit_entry" ? command.reprice : undefined;
  const categoryAtStart = validateAssignment || reprice !== undefined ? await catalogHistory(tx, workspaceId) : [];
  if (validateAssignment) {
    const selected = resolveWorkCategory(categoryAtStart, startMs, projectId, taskId);
    if (!selected) return fail("validation", "The project or task was unavailable at the start time. Choose a different project, task, or start time.");
    category = { ...selected, description, rate: prior ? prior.category.rate : selected.rate };
  }
  if (!category) return fail("validation", "Choose a project.");
  if (reprice !== undefined) {
    const rate = resolveHistoricalRate(categoryAtStart, startMs, projectId);
    if (rate === undefined || !sameRate(rate, reprice)) {
      return fail("validation", "The historical rate changed. Reopen the entry to review the rate.");
    }
    category = { ...category, rate };
  }
  if (command.action === "add_entry" && expectedRate !== undefined && !sameRate(expectedRate, category.rate)) {
    return fail("stale_version", "The rate changed while this Mac was offline. Review the saved time and its rate.");
  }
  const id = prior?.id ?? entryId ?? randomUUID();
  const entry: TimerEntry = {
    ...prior, id, sessionId: prior?.sessionId ?? id, version: (prior?.version ?? 0) + 1,
    category: { ...category, billable, description }, segments,
    durationMs: segments.reduce((total, segment) => total + segment.endMs - segment.startMs, 0),
  };
  if (prior) await tx.update(timerEntries).set({ entry }).where(and(entryScope, eq(timerEntries.id, id)));
  else await tx.insert(timerEntries).values({ id, userId, workspaceId, sessionId: id, entry });
  return { entry };
}
