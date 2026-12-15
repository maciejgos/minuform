import { invoke } from "@tauri-apps/api/core";
import { useMenuBarElapsed } from "@minuform/ui/display-preferences";
import { Settings, type SettingsTransport } from "@minuform/ui/settings";
import { useMemo, useState, type ReactNode } from "react";
import { version } from "../../../package.json";
import { useDesktopCatalog } from "./projects";

function MenuBarPreference() {
  const [elapsed, setElapsed] = useMenuBarElapsed();
  const [error, setError] = useState(false);
  return <>
    <label><input type="checkbox" checked={elapsed} onChange={event => {
      try { setElapsed(event.target.checked); setError(false); }
      catch { setError(true); }
    }} /> Show elapsed time in the menu bar</label>
    {error && <p role="alert">Couldn’t save the menu bar preference on this Mac.</p>}
  </>;
}

export function DesktopSettings({ workspaceId, userId, signOut }: { workspaceId: string; userId: string; signOut: ReactNode }) {
  const catalog = useDesktopCatalog(workspaceId);
  const transport = useMemo<SettingsTransport>(() => {
    async function request<T>(action: string, fields?: object): Promise<T> {
      const result = await invoke<T | { message: string }>("settings_request", { workspaceId, request: { action, ...fields } });
      if (result && typeof result === "object" && "message" in result) throw new Error(result.message);
      return result;
    }
    async function download(action: string) {
      const { file } = await request<{ file: string }>(action);
      return `Saved ${file} in Downloads.`;
    }
    return {
      readWorkspace: () => request("workspace"),
      saveWorkspace: (body, key) => request("save_workspace", { body, key }),
      readAccount: () => request("account"),
      exportAccount: () => download("export"),
      exportLocal: () => download("export_local"),
      revoke: id => request("revoke", { id }),
      remove: confirmation => request("delete", { confirmation }),
    };
  }, [workspaceId]);
  return <Settings workspaceId={workspaceId} userId={userId} transport={transport} catalog={catalog}
    signOut={signOut} appVersion={version} navigationMode="hash" nativeDisplay={<MenuBarPreference />} />;
}
