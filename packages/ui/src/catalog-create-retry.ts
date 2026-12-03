import type { CatalogFields } from "@minuform/contracts";

type Attempt = { id: string; key: string; fingerprint: string };
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

function readAttempt(slot: string): Attempt | undefined {
  const value: unknown = JSON.parse(localStorage.getItem(slot) ?? "null");
  if (value && typeof value === "object" && "id" in value && "key" in value && "fingerprint" in value
    && typeof value.id === "string" && uuid.test(value.id) && typeof value.key === "string" && uuid.test(value.key)
    && typeof value.fingerprint === "string" && /^[\da-f]{64}$/.test(value.fingerprint)) {
    return { id: value.id, key: value.key, fingerprint: value.fingerprint };
  }
}

function withSlot<T>(slot: string, operation: () => T): Promise<T> {
  return navigator.locks?.request(slot, operation) ?? Promise.resolve(operation());
}

export function catalogCreateRetries(workspaceId: string) {
  // Persist the attempt across tabs and app relaunches. Keep only its IDs and
  // payload fingerprint in storage, so this never becomes an offline write queue.
  const attempts = new Map<string, Attempt>();
  return {
    async begin(fields: Exclude<CatalogFields, { kind: "workspace_rate" }>) {
      const slot = `minuform:catalog-create:${workspaceId}:${fields.kind}${fields.kind === "task" ? `:${fields.projectId}` : ""}`;
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(fields)));
      const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
      const attempt = await withSlot(slot, () => {
        let previous = attempts.get(slot);
        try {
          previous = readAttempt(slot) ?? previous;
        } catch {
          // The current view still supports retry when browser storage is unavailable.
        }
        const next = {
          id: previous?.id ?? crypto.randomUUID(),
          key: previous?.fingerprint === fingerprint ? previous.key : crypto.randomUUID(),
          fingerprint,
        };
        try {
          localStorage.setItem(slot, JSON.stringify(next));
          attempts.delete(slot);
        } catch {
          attempts.set(slot, next);
        }
        return next;
      });

      return {
        id: attempt.id,
        key: attempt.key,
        clear() {
          return withSlot(slot, () => {
            if (attempts.get(slot)?.key === attempt.key) attempts.delete(slot);
            try {
              if (readAttempt(slot)?.key === attempt.key) localStorage.removeItem(slot);
            } catch {
              // Storage can be disabled or cleared independently of the view.
            }
          });
        },
      };
    },
  };
}
