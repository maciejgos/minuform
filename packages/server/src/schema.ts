import { check, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { CatalogFields, CatalogRecord, WorkspaceMutationResult } from "@minuform/contracts";

export const users = pgTable("users", {
  id: uuid().primaryKey(),
});

export const workspaces = pgTable("workspaces", {
  id: uuid().primaryKey(),
  ownerId: uuid("owner_id").notNull().unique().references(() => users.id),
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
