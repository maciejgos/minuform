import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import type { EntryCommand, SyncMutation, TimerCommand, TimerDay, TimerDayResult, TimerEntry, TimerResult, TimerSession, TimerState } from "@minuform/contracts";
import { elapsedMs, timerBoundary, transitionTimer } from "@minuform/domain";
import { resolveWorkCategory, sameRate } from "@minuform/domain/catalog";
import { catalogHistory, parseRate } from "./catalog.ts";
import { mutateEntry } from "./entry.ts";
import type { Database } from "./database.ts";
import { activeTimers, timerEntries, timerMutations, workspaces } from "./schema.ts";

const liveEntry = sql`(${timerEntries.entry}->>'deleted') is distinct from 'true'`;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type ErrorCode = Extract<TimerResult, { error: unknown }>["error"]["code"];

function failure(code: ErrorCode, message: string): Extract<TimerResult, { error: unknown }> {
  return { error: { code, message } };
}

function parseEntry(body: Record<string, unknown>): EntryCommand | undefined {
  const { action, entryId, expectedVersion, projectId, taskId, description, startMs, endMs, billable } = body;
  if (action !== "add_entry" && action !== "edit_entry" && action !== "delete_entry") return;
  const version = typeof entryId === "string" && uuid.test(entryId) && typeof expectedVersion === "number" &&
    Number.isInteger(expectedVersion) && expectedVersion >= 1 && expectedVersion < 2_147_483_647
    ? { entryId: entryId.toLowerCase(), expectedVersion } : undefined;
  if (action === "delete_entry") return version && { action, ...version };
  if (typeof projectId !== "string" || !uuid.test(projectId) ||
    (taskId !== null && (typeof taskId !== "string" || !uuid.test(taskId))) ||
    typeof description !== "string" || description.length > 4000 ||
    typeof startMs !== "number" || typeof endMs !== "number" || typeof billable !== "boolean") return;
  const fields = { projectId: projectId.toLowerCase(), taskId: taskId?.toLowerCase() ?? null, description, startMs, endMs, billable };
  if (action === "add_entry") return { action, ...fields };
  const reprice = parseRate(body.reprice);
  if (body.reprice !== undefined && reprice === undefined) return;
  return version && { action, ...version, ...fields, ...(reprice !== undefined && { reprice }) };
}

function parseCommand(value: unknown): TimerCommand | EntryCommand | undefined {
  if (!value || typeof value !== "object") return;
  const { action, sessionId, expectedVersion, projectId, taskId, description, recoveryEndMs } =
    value as Record<string, unknown>;
  if (action !== "start" && action !== "pause" && action !== "resume" && action !== "stop" && action !== "switch") return parseEntry(value as Record<string, unknown>);
  if (action !== "start" && (typeof sessionId !== "string" || !uuid.test(sessionId) ||
    typeof expectedVersion !== "number" || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || expectedVersion > 2_147_483_647)) return;
  const version = { sessionId: String(sessionId).toLowerCase(), expectedVersion: Number(expectedVersion) };
  if (action === "start" || action === "switch") {
    if (typeof projectId !== "string" || !uuid.test(projectId) ||
      (taskId !== null && (typeof taskId !== "string" || !uuid.test(taskId))) ||
      typeof description !== "string" || description.length > 4000) return;
    const selection = { projectId: projectId.toLowerCase(), taskId: taskId?.toLowerCase() ?? null, description };
    return action === "start" ? { action, ...selection } : { action, ...version, ...selection };
  }
  if (action === "stop") {
    if (recoveryEndMs === undefined) return { action, ...version };
    if (typeof recoveryEndMs !== "number" || !Number.isSafeInteger(recoveryEndMs) ||
      recoveryEndMs < 0 || recoveryEndMs > 8_640_000_000_000_000) return;
    return { action, ...version, recoveryEndMs };
  }
  return { action, ...version };
}

function view(active: TimerSession | null, now: number): TimerState {
  if (!active) return { active, elapsedMs: 0, recovery: null };
  const boundary = timerBoundary(active.journal);
  return {
    active,
    elapsedMs: elapsedMs(active.journal, Math.max(boundary, now)),
    recovery: now < boundary ? { minimumEndMs: boundary } : null,
  };
}

export function timerService(db: Database, clock = Date.now) {
  function scope(userId: string, workspaceId: string) {
    return and(eq(workspaces.id, workspaceId), eq(workspaces.ownerId, userId));
  }

  return {
    async read(userId: string, workspaceId: string): Promise<TimerResult> {
      const [row] = await db.select({ session: activeTimers.session }).from(workspaces)
        .leftJoin(activeTimers, and(eq(activeTimers.workspaceId, workspaces.id), eq(activeTimers.userId, userId)))
        .where(scope(userId, workspaceId));
      return row ? view(row.session, clock()) : failure("not_found", "Workspace not found.");
    },

    async readDay(userId: string, workspaceId: string, day: TimerDay): Promise<TimerDayResult> {
      const { startMs, endMs } = day;
      if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < 0 ||
        endMs <= startMs || endMs - startMs > 33 * 86_400_000) {
        return failure("validation", "Invalid entry range.");
      }
      return db.transaction(async tx => {
        const [row] = await tx.select({ session: activeTimers.session }).from(workspaces)
          .leftJoin(activeTimers, and(eq(activeTimers.workspaceId, workspaces.id), eq(activeTimers.userId, userId)))
          .where(scope(userId, workspaceId));
        if (!row) return failure("not_found", "Workspace not found.");

        const entryScope = and(eq(timerEntries.userId, userId), eq(timerEntries.workspaceId, workspaceId));
        const entries = await tx.select({ entry: timerEntries.entry }).from(timerEntries)
          .where(and(entryScope, liveEntry, sql`exists (
            select 1 from jsonb_array_elements(${timerEntries.entry}->'segments') as segment
            where (segment->>'startMs')::bigint < ${endMs}
              and ((segment->>'endMs')::bigint > ${startMs}
                or ((segment->>'startMs')::bigint = ${startMs}
                  and (segment->>'endMs')::bigint = ${startMs}))
          )`));
        const projectId = sql<string>`${timerEntries.entry}->'category'->>'projectId'`;
        const recent = await tx.select({ projectId }).from(timerEntries).where(and(entryScope, liveEntry))
          .groupBy(projectId)
          .orderBy(desc(sql`max((${timerEntries.entry}->'segments'->-1->>'endMs')::bigint)`), projectId);
        return { ...view(row.session, clock()), entries: entries.map(row => row.entry),
          recentProjectIds: recent.map(row => row.projectId) };
      }, { isolationLevel: "repeatable read", accessMode: "read only" });
    },

    async execute(userId: string, workspaceId: string, key: string, body: unknown, replay?: Pick<SyncMutation, "occurredAtMs" | "entryId" | "sessionId" | "expectedRate">, nonBillableOnly = false): Promise<TimerResult> {
      const command = parseCommand(body);
      if (!command || !uuid.test(key)) return failure("validation", "Invalid timer command or idempotency key.");
      if (replay && (!Number.isSafeInteger(replay.occurredAtMs) || replay.occurredAtMs < 0 ||
        (replay.entryId !== undefined && !uuid.test(replay.entryId)) ||
        (replay.sessionId !== undefined && !uuid.test(replay.sessionId)) ||
        (["start", "switch"].includes(command.action) !== (replay.sessionId !== undefined)) ||
        (["add_entry", "stop", "switch"].includes(command.action) !== (replay.entryId !== undefined)))) {
        return failure("validation", "Invalid offline journal timestamp or identity.");
      }
      const { expectedRate, ...identity } = replay ?? {};
      // Rate is a guard on the first write. Keep the receipt identity compatible with queued retries.
      const fingerprint = JSON.stringify(replay ? { command, ...identity } : command);
      return db.transaction(async tx => {
        // The catalog also locks this row, so archive and start have a defined order.
        const [workspace] = await tx.select({ id: workspaces.id }).from(workspaces)
          .where(scope(userId, workspaceId)).for("update");
        if (!workspace) return failure("not_found", "Workspace not found.");
        const mutationScope = and(eq(timerMutations.workspaceId, workspaceId), eq(timerMutations.key, key));
        const [receipt] = await tx.select().from(timerMutations).where(mutationScope);
        if (receipt) return receipt.fingerprint === fingerprint ? receipt.result :
          failure("idempotency_conflict", "This key already belongs to a different timer command.");

        const record = async (result: TimerResult) => {
          await tx.insert(timerMutations).values({ workspaceId, key, fingerprint, result });
          return result;
        };
        const receivedAtMs = clock();
        if (replay && replay.occurredAtMs > receivedAtMs + 2_000) {
          return record(failure("clock_recovery", "The Mac journal timestamp is ahead of the server."));
        }
        const now = replay?.occurredAtMs ?? receivedAtMs;
        const apply = async (): Promise<TimerResult> => {
          const activeScope = and(eq(activeTimers.userId, userId), eq(activeTimers.workspaceId, workspaceId));
          const [slot] = await tx.select().from(activeTimers).where(activeScope);
          const active = slot?.session ?? null;
          const entryScope = and(eq(timerEntries.userId, userId), eq(timerEntries.workspaceId, workspaceId));

          if (replay?.entryId) {
            const [existing] = await tx.select({ id: timerEntries.id }).from(timerEntries)
              .where(eq(timerEntries.id, replay.entryId));
            if (existing) return failure("idempotency_conflict", "This entry identity is already in use.");
          }
          if (replay?.sessionId) {
            const [existing] = await tx.select({ id: timerEntries.id }).from(timerEntries)
              .where(eq(timerEntries.sessionId, replay.sessionId));
            if (existing || active?.id === replay.sessionId) {
              return failure("idempotency_conflict", "This session identity is already in use.");
            }
          }
          if (command.action === "add_entry" || command.action === "edit_entry" || command.action === "delete_entry") {
            const result = await mutateEntry(tx, entryScope, workspaceId, userId, command, active, now, replay?.entryId, expectedRate);
            return result.error ? { error: result.error } : { ...view(active, now), entry: result.entry };
          }

          if (command.action === "stop" && !replay) {
            const [completed] = await tx.select({ entry: timerEntries.entry }).from(timerEntries)
              .where(and(entryScope, eq(timerEntries.sessionId, command.sessionId)));
            if (completed) return { ...view(active, now), entry: completed.entry };
          }

          if (command.action === "start") {
            if (active) return failure("active_timer", "Finish or switch the active timer first.");
          } else if (!active || active.id !== command.sessionId || active.version !== command.expectedVersion) {
            return failure("stale_version", "The active timer changed. Refresh and retry.");
          }

          if (nonBillableOnly && active?.category.billable) return failure("validation", "Manage billable timers in Minuform.");

          let next: TimerSession | null = active;
          let entry: TimerEntry | undefined;
          if (active && command.action !== "start") {
            const action = command.action === "switch" ? "stop" : command.action;
            const end = command.action === "stop" ? command.recoveryEndMs ?? now : now;
            if (command.action === "stop" && command.recoveryEndMs !== undefined &&
              (active.journal.openSinceMs === null || end < timerBoundary(active.journal))) {
              return failure("validation", "Choose an end at or after the open segment start.");
            }
            if (command.action === "switch" && now < timerBoundary(active.journal)) {
              return failure("clock_recovery", "Recover the active timer before switching.");
            }
            const journal = transitionTimer(active.journal, action, end);
            if (journal === "invalid_transition") return failure(journal, "This action is invalid for the current timer state.");
            if (journal === "clock_recovery") return failure(journal, "Choose an end time to recover this timer.");
            if (action === "stop") {
              entry = { id: replay?.entryId ?? randomUUID(), sessionId: active.id, version: 1, category: active.category,
                segments: journal.segments, durationMs: elapsedMs(journal, end) };
              next = null;
            } else {
              next = { ...active, version: active.version + 1, journal };
            }
          }

          if (command.action === "start" || command.action === "switch") {
            const revisions = await catalogHistory(tx, workspaceId);
            const category = resolveWorkCategory(revisions, replay ? now : Infinity, command.projectId, command.taskId);
            if (!category) return failure("validation", "Choose an active project and a task belonging to it.");
            if (nonBillableOnly && category.billable) return failure("validation", "Manage billable timers in Minuform.");
            if (expectedRate !== undefined && !sameRate(expectedRate, category.rate)) {
              return failure("stale_version", "The rate changed while this Mac was offline. Review the saved time and its rate.");
            }
            next = { id: replay?.sessionId ?? randomUUID(), version: 1, category: { ...category, description: command.description },
              journal: { segments: [], openSinceMs: now } };
          }

          // A newly opened segment must start after existing work. A recovered end
          // is checked against every closed segment using half-open intervals.
          const open = next?.journal.openSinceMs;
          const segments = entry?.segments.filter(segment => segment.endMs > segment.startMs) ?? [];
          const overlap = segments.map(segment => sql`(
            (segment->>'startMs')::bigint < ${segment.endMs} and (segment->>'endMs')::bigint > ${segment.startMs}
          )`);
          if (open !== null && open !== undefined) overlap.push(sql`(segment->>'endMs')::bigint > ${open}`);
          if (overlap.length) {
            const [conflict] = await tx.select({ id: timerEntries.id }).from(timerEntries)
              .where(and(entryScope, liveEntry, sql`exists (
                select 1 from jsonb_array_elements(${timerEntries.entry}->'segments') as segment
                where (segment->>'endMs')::bigint > (segment->>'startMs')::bigint
                and (${sql.join(overlap, sql` or `)})
              )`)).limit(1);
            if (conflict) return failure("overlap", "This timer would overlap completed work.");
          }

          if (entry) await tx.insert(timerEntries).values({ id: entry.id, userId, workspaceId, sessionId: entry.sessionId, entry });
          if (next) {
            await tx.insert(activeTimers).values({ userId, workspaceId, session: next })
              .onConflictDoUpdate({ target: activeTimers.userId, set: { workspaceId, session: next } });
          } else {
            await tx.delete(activeTimers).where(activeScope);
          }
          return { ...view(next, now), ...(entry && { entry }) };
        };
        const result = await apply();
        return replay || !("error" in result) ? record(result) : result;
      });
    },
  };
}
