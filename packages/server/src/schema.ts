import { bigint, boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { CatalogFields, CatalogRecord, SyncChange, TimerEntry, TimerResult, TimerSession, WorkspaceMutationResult } from "@minuform/contracts";

export const users = pgTable("users", {
  id: uuid().primaryKey(),
});

export const workspaces = pgTable("workspaces", {
  id: uuid().primaryKey(),
  ownerId: uuid("owner_id").notNull().unique().references(() => users.id),
  preferredCurrency: text("preferred_currency"),
  timeZone: text("time_zone").notNull().default("UTC"),
  version: integer().notNull().default(1),
}, table => [check("workspace_version_positive", sql`${table.version} > 0`)]);

export const workspaceMutations = pgTable("workspace_mutations", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  key: uuid().notNull(),
  fingerprint: text().notNull(),
  result: jsonb().$type<WorkspaceMutationResult>().notNull(),
}, table => [primaryKey({ columns: [table.workspaceId, table.key] })]);

export const identities = pgTable("identities", {
  issuer: text().notNull(),
  subject: text().notNull(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, table => [primaryKey({ columns: [table.issuer, table.subject] })]);

export const loginAttempts = pgTable("login_attempts", {
  stateHash: text("state_hash").primaryKey(),
  browserHash: text("browser_hash").notNull(),
  nonce: text().notNull(),
  challenge: text(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const desktopCodes = pgTable("desktop_codes", {
  hash: text().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  challenge: text().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const sessions = pgTable("sessions", {
  id: uuid().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text().$type<"web" | "desktop">().notNull(),
  accessHash: text("access_hash").notNull().unique(),
  accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

export const desktopRefreshTokens = pgTable("desktop_refresh_tokens", {
  hash: text().primaryKey(),
  sessionId: uuid("session_id").notNull().references(() => sessions.id, { onDelete: "cascade" }),
  usedAt: timestamp("used_at", { withTimezone: true }),
  operationHash: text("operation_hash"),
});

export const catalogRevisions = pgTable("catalog_revisions", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  id: uuid().notNull(),
  version: integer().notNull(),
  effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull(),
  fields: jsonb().$type<CatalogFields>().notNull(),
}, table => [
  primaryKey({ columns: [table.workspaceId, table.id, table.version] }),
  check("catalog_version_positive", sql`${table.version} > 0`),
]);

export const catalogMutations = pgTable("catalog_mutations", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  key: uuid().notNull(),
  fingerprint: text().notNull(),
  record: jsonb().$type<CatalogRecord>().notNull(),
}, table => [primaryKey({ columns: [table.workspaceId, table.key] })]);

export const activeTimers = pgTable("active_timers", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  session: jsonb().$type<TimerSession>().notNull(),
});

export const timerEntries = pgTable("timer_entries", {
  id: uuid().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  sessionId: uuid("session_id").notNull().unique(),
  entry: jsonb().$type<TimerEntry>().notNull(),
}, table => [index("timer_entries_workspace_user_idx").on(table.workspaceId, table.userId)]);

export const timerMutations = pgTable("timer_mutations", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  key: uuid().notNull(),
  fingerprint: text().notNull(),
  result: jsonb().$type<TimerResult>().notNull(),
}, table => [primaryKey({ columns: [table.workspaceId, table.key] })]);

export const syncHeads = pgTable("sync_heads", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
  revision: bigint({ mode: "bigint" }).notNull(),
});

export const syncChanges = pgTable("sync_changes", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  revision: bigint({ mode: "bigint" }).notNull(),
  change: jsonb().$type<SyncChange>().notNull(),
}, table => [primaryKey({ columns: [table.workspaceId, table.revision] })]);

// One shared budget per owner across grants, transports and function instances.
export const agentUsage = pgTable("agent_usage", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  minute: timestamp("minute", { withTimezone: true }).notNull(),
  calls: integer("calls").notNull(),
});

export const agentGrants = pgTable("agent_grants", {
  id: uuid().primaryKey(),
  sessionId: uuid("session_id").notNull().references(() => sessions.id, { onDelete: "cascade" }),
  clientId: text("client_id").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  resource: text().notNull(),
  scope: text().array().notNull(),
  challenge: text().notNull(),
  state: text().notNull(),
  consentHash: text("consent_hash").unique(),
  codeHash: text("code_hash").unique(),
  consumed: integer().notNull().default(0),
  tokenHash: text("token_hash").unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, table => [index("agent_grants_expiry").on(table.expiresAt)]);

export const agentLimits = pgTable("agent_limits", {
  bucket: integer().primaryKey(),
  minute: timestamp("minute", { withTimezone: true }).notNull(),
  calls: integer().notNull(),
});


// Used token digests remain until the family expires so replay revokes the whole grant.
export const agentRefreshTokens = pgTable("agent_refresh_tokens", {
  tokenHash: text("token_hash").primaryKey(),
  grantId: uuid("grant_id").notNull().references(() => agentGrants.id, { onDelete: "cascade" }),
  generation: integer().notNull(),
  used: boolean().notNull().default(false),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, table => [uniqueIndex("agent_refresh_generation").on(table.grantId, table.generation)]).enableRLS();

// The web owner confirms the immutable proposal. A stored result makes form
// retries safe alongside the existing workspace mutation receipts.
export const agentActions = pgTable("agent_actions", {
  id: uuid().primaryKey(),
  grantId: uuid("grant_id").notNull().references(() => agentGrants.id, { onDelete: "cascade" }),
  action: text().notNull(),
  args: jsonb().$type<Record<string, unknown>>().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  result: jsonb().$type<Record<string, unknown>>(),
}, table => [index("agent_actions_expiry").on(table.expiresAt), index("agent_actions_grant").on(table.grantId)]).enableRLS();
