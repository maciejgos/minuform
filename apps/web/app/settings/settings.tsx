"use client";

import { Settings, type SettingsTransport } from "@minuform/ui/settings";
import { useMemo, type ReactNode } from "react";
import { version } from "../../../../package.json";
import { useWebCatalog } from "../projects/projects";

async function request(path: string, init?: RequestInit) {
  const response = await fetch(path, { ...init, cache: "no-store" });
  if (response.status === 204) return null;
  const result = await response.json().catch(() => undefined);
  if (!result || (!response.ok && !result.error)) {
    throw new Error(result?.message ?? "Settings is unavailable. Try again.");
  }
  return result;
}

export function WebSettings({ workspaceId, userId, signOut }: { workspaceId: string; userId: string; signOut: ReactNode }) {
  const catalog = useWebCatalog(workspaceId);
  const transport = useMemo<SettingsTransport>(() => {
    const account = `/api/v1/account?userId=${encodeURIComponent(userId)}`;
    const workspace = `/api/v1/workspaces/${workspaceId}`;
    function accountAction(body: object) {
      return request("/api/v1/account", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, userId }),
      });
    }
    return {
      readWorkspace: () => request(workspace),
      saveWorkspace: (body, key) => request(workspace, {
        method: "PATCH", headers: { "content-type": "application/json", "idempotency-key": key }, body: JSON.stringify(body),
      }),
      readAccount: () => request(account),
      async exportAccount() {
        const data = await request(`${account}&export=1`);
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = "minuform-account.json";
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
        return "Account export prepared.";
      },
      revoke: async sessionId => { await accountAction({ action: "revoke", sessionId }); },
      remove: async confirmation => {
        await accountAction({ action: "delete", confirmation });
        window.location.assign("/sign-in");
      },
    };
  }, [workspaceId, userId]);
  return <Settings workspaceId={workspaceId} userId={userId} transport={transport} catalog={catalog} signOut={signOut} appVersion={version} />;
}
