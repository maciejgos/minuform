export interface Workspace {
  id: string;
  timeZone: string;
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
}

export interface WorkspaceMutation extends UpdateWorkspace {
  idempotencyKey: string;
}

export type WorkspaceMutationResult = { workspace: Workspace } | { error: ApiError };
