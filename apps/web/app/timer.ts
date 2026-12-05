"use client";

import type { TimerTransport } from "@minuform/contracts";
import { useMemo } from "react";

export function useWebTimer(workspaceId: string) {
  return useMemo<TimerTransport>(() => {
    const endpoint = `/api/v1/workspaces/${workspaceId}/timer`;
    return {
      async read({ startMs, endMs }) {
        const response = await fetch(`${endpoint}?startMs=${startMs}&endMs=${endMs}`, { cache: "no-store" });
        return response.json();
      },
      async execute(command, key) {
        const entries = `/api/v1/workspaces/${workspaceId}/entries`;
        const url = command.action === "add_entry" ? entries
          : "entryId" in command ? `${entries}/${command.entryId}` : `${endpoint}/${command.action}`;
        const method = command.action === "edit_entry" ? "PATCH" : command.action === "delete_entry" ? "DELETE" : "POST";
        const response = await fetch(url, {
          method,
          signal: AbortSignal.timeout(12_000),
          headers: { "content-type": "application/json", "idempotency-key": key },
          body: JSON.stringify(command),
        });
        return response.json();
      },
    };
  }, [workspaceId]);
}
