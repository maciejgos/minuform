import { check, integer, jsonb, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { WorkspaceMutationResult } from "@minuform/contracts";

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
