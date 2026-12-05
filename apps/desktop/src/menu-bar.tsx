import type { TimerState } from "@minuform/contracts";
import { invoke } from "@tauri-apps/api/core";
import { FirstProjectGate } from "@minuform/ui/onboarding";
import { Today, TodayEntryControls, useElapsedTime } from "@minuform/ui/today";
import { useEffect, useState } from "react";
import { DesktopSync } from "./sync";
import { DesktopAuth } from "./auth";
import { useDesktopCatalog } from "./projects";
import { useDesktopTimer } from "./timer";
import "./menu-bar.css";

const preferenceKey = "minuform.menu-bar.elapsed";

function setTitle(title: string | null) {
  void invoke("menu_bar_title", { title }).catch(() => undefined);
}

function openMain() {
  showMain(false);
}

function showMain(reviewSync: boolean) {
  void invoke("menu_bar_action", { openMain: true, reviewSync }).catch(() => undefined);
}

const setupInMain = <div className="menu-bar-empty">
  <p role="status">Open Minuform to finish setting up your workspace.</p>
  <button type="button" onClick={openMain}>Open Minuform</button>
</div>;

function MenuBarStatus({ workspaceId, showElapsed, subscribe }: {
  workspaceId: string;
  showElapsed: boolean;
  subscribe: ReturnType<typeof useDesktopTimer>["subscribe"];
}) {
  const [sample, setSample] = useState<{ timer: TimerState; sampledAt: number }>();

  useEffect(() => {
    let disposed = false;
    let generation = 0;
    async function refresh() {
      const current = ++generation;
      try {
        const timer = await invoke<TimerState>("timer_request", { workspaceId });
        if (!disposed && current === generation) setSample({ timer, sampledAt: performance.now() });
      } catch {
        if (!disposed && current === generation) setSample(undefined);
      }
    }

    // Register before the initial read so a start in Today cannot fall between them.
    const unsubscribe = subscribe(refresh, { refreshOnListen: true });
    window.addEventListener("focus", refresh);
    return () => {
      disposed = true;
      unsubscribe();
      window.removeEventListener("focus", refresh);
      setTitle(null);
    };
  }, [workspaceId, subscribe]);

  const timer = sample?.timer;
  const running = !!timer?.active && timer.active.journal.openSinceMs !== null && !timer.recovery;
  const { display } = useElapsedTime(timer?.elapsedMs ?? 0, sample?.sampledAt ?? 0, running && showElapsed);
  const indicator = !timer?.active ? "" : timer.recovery ? "!" : running ? "●" : "Ⅱ";
  const title = !indicator ? null : showElapsed ? `${indicator} ${display}` : indicator;
  useEffect(() => setTitle(title), [title]);
  return null;
}

function MenuBarWorkspace({ workspaceId, desktopDraftScope, offline, authStatus, showElapsed }: {
  workspaceId: string;
  desktopDraftScope: string;
  offline: boolean;
  authStatus: "active" | "offline" | "expired";
  showElapsed: boolean;
}) {
  const catalogTransport = useDesktopCatalog(workspaceId);
  const timer = useDesktopTimer(workspaceId);

  return <>
    <MenuBarStatus workspaceId={workspaceId} showElapsed={showElapsed} subscribe={timer.subscribe} />
    <FirstProjectGate transport={catalogTransport} offline={offline} alternateSetup={setupInMain}>
      {catalog => <TodayEntryControls>
        <Today workspaceId={workspaceId} catalog={catalog} desktopDraftScope={desktopDraftScope} {...timer} local offline={offline}
          compact />
        <DesktopSync workspaceId={workspaceId} catalog={catalog} timer={timer} authStatus={authStatus} openMain={showMain} />
      </TodayEntryControls>}
    </FirstProjectGate>
  </>;
}

export function MenuBar() {
  const [showElapsed, setShowElapsed] = useState(() => localStorage.getItem(preferenceKey) === "true");

  useEffect(() => {
    function dismiss(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      void invoke("menu_bar_action", { openMain: false }).catch(() => undefined);
    }
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, []);

  return <main className="menu-bar" data-destination="today" aria-label="Minuform timer">
    <header>
      <div className="shell-brand"><span className="shell-mark" aria-hidden="true" />minuform</div>
      <details>
        <summary aria-label="Menu bar options">•••</summary>
        <label><input type="checkbox" checked={showElapsed} onChange={event => {
          const checked = event.target.checked;
          localStorage.setItem(preferenceKey, String(checked));
          setShowElapsed(checked);
        }} /> Show elapsed in menu bar</label>
      </details>
    </header>
    <DesktopAuth signedOut={message => <div className="menu-bar-empty">
      <p role="status">{message}</p>
      <button type="button" onClick={openMain}>Open Minuform</button>
    </div>}>
      {(_, account, offline, authStatus) => <MenuBarWorkspace key={`${account.userId}:${account.workspaceId}`}
        workspaceId={account.workspaceId} desktopDraftScope={`${account.userId}:${account.workspaceId}:menu-bar`} offline={offline} authStatus={authStatus} showElapsed={showElapsed} />}
    </DesktopAuth>
  </main>;
}
