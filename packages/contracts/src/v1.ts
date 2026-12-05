export interface Workspace {
  id: string;
  timeZone: string;
  preferredCurrency?: string | null;
  version: number;
}

export type ApiError =
  | { code: "validation"; message: string }
  | { code: "unauthenticated" | "forbidden" | "not_found"; message: string }
  | { code: "stale_version"; message: string; current: Workspace }
  | { code: "idempotency_conflict"; message: string };

export interface UpdateWorkspace {
  expectedVersion: number;
  timeZone: string;
  preferredCurrency?: string | null;
}

export interface WorkspaceMutation extends UpdateWorkspace {
  idempotencyKey: string;
}

export type WorkspaceMutationResult = { workspace: Workspace } | { error: ApiError };

export interface AuthAccount {
  userId: string;
  workspaceId: string;
}

export interface DesktopCredentials extends AuthAccount {
  accessToken: string;
  refreshToken: string;
}

export type DesktopRefreshResult =
  | ({ status: "active" } & DesktopCredentials)
  | { status: "expired" | "revoked" };

export type * from "./catalog.ts";

export type * from "./timer.ts";

export type { SyncMutation, SyncChange, SyncSnapshot, SyncPage, SyncPushResult } from "./sync.ts";

export interface AccountSettings {
  userId: string;
  sessionId: string;
  sessions: { id: string; kind: "web" | "desktop"; expiresAt: string }[];
}
