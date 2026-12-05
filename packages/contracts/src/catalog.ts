export interface HourlyRate {
  hourlyMinor: number;
  currency: string;
}

export type CatalogFields =
  | { kind: "client"; name: string; archived: boolean }
  | { kind: "project"; name: string; archived: boolean; clientId: string | null;
      description: string; billable: boolean; rate: HourlyRate | null }
  | { kind: "task"; name: string; archived: boolean; projectId: string }
  | { kind: "workspace_rate"; rate: HourlyRate | null };

export type CatalogRecord = CatalogFields & { id: string; version: number; effectiveAt: string };
export type CatalogMutation = CatalogFields & { id: string; expectedVersion: number };
export type FirstProjectMutation = {
  firstProject: true;
  id: string;
  name: string;
  clientId: string | null;
  newClient: { id: string; name: string } | null;
  rate: HourlyRate | null;
};

export type CatalogError = {
  code: "validation" | "unauthenticated" | "forbidden" | "not_found" | "stale_version" | "idempotency_conflict" | "onboarding_complete";
  message: string;
};

export type CatalogSnapshot = {
  records: CatalogRecord[];
  revisions?: CatalogRecord[];
  timeZone?: string;
  preferredCurrency?: string | null;
  firstProjectId?: string;
  offline?: boolean;
};
export type CatalogResponse = CatalogSnapshot | { error: CatalogError };
export type CatalogMutationResponse = { record: CatalogRecord; records: CatalogRecord[]; revisions?: CatalogRecord[] } | { error: CatalogError };

export type CatalogRequest =
  | { method: "GET" }
  | { method: "PUT"; body: CatalogMutation | FirstProjectMutation; key: string };
export type CatalogTransport = (request: CatalogRequest) => Promise<CatalogResponse | CatalogMutationResponse>;
