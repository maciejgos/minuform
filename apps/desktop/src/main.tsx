import { AppShell, type Destination } from "@minuform/ui";
import "@minuform/ui/shell.css";
import { FirstProjectGate } from "@minuform/ui/onboarding";
import { Today, TodayDate, TodayEntryAction, TodayEntryControls } from "@minuform/ui/today";
import "@minuform/ui/today.css";
import { History } from "@minuform/ui/history";
import "@minuform/ui/history.css";
import { Reports } from "@minuform/ui/reports";
import "@minuform/ui/reports.css";
import { StrictMode, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { DisplayAppearance } from "@minuform/ui/display-preferences";
import { DesktopSettings } from "./settings";
import { MenuBar } from "./menu-bar";
import { useDesktopTimer } from "./timer";
import { DesktopSync } from "./sync";
import { DesktopAuth } from "./auth";
import { DesktopProjects, useDesktopCatalog } from "./projects";

function subscribeToNavigation(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function getDestination(): Destination {
  const route = window.location.hash.slice(2);
  if (route.startsWith("settings/")) return "settings";
  return route === "history" || route === "reports" || route === "projects" || route === "settings" ? route : "today";
}

function DesktopWorkspace({ workspaceId, userId, signOut, desktopDraftScope, controls, offline, authStatus }: {
  workspaceId: string;
  userId: string;
  signOut: ReactNode;
  desktopDraftScope: string;
  controls: ReactNode;
  offline: boolean;
  authStatus: "active" | "offline" | "expired";
}) {
  const transport = useDesktopCatalog(workspaceId);
  const timer = useDesktopTimer(workspaceId);
  const destination = useSyncExternalStore(subscribeToNavigation, getDestination);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousDestination = useRef(destination);
  const focusToday = useRef(false);

  useEffect(() => {
    if (previousDestination.current !== destination) {
      previousDestination.current = destination;
      heading.current?.focus();
    }
  }, [destination]);

  if (destination === "settings") return <AppShell destination="settings" navigationMode="hash" headingRef={heading}>
    <DesktopSettings workspaceId={workspaceId} userId={userId} signOut={signOut} />
  </AppShell>;

  const hasEntryAction = destination === "today" || destination === "history";
  return <FirstProjectGate transport={transport} offline={offline} today={destination === "today"} accountControls={<>{controls}<a href="#/settings">Settings</a></>} onComplete={() => {
    focusToday.current = true;
    window.location.hash = "/today";
  }}>
    {catalog => destination === "reports"
      ? <Reports catalog={catalog} {...timer} local offline={offline || authStatus === "expired"}
          shell={{ navigationMode: "hash", workspaceAction: controls, headingRef: heading }}
          saveCsv={async (filename, csv) => {
            const file = await invoke<string>("save_report_csv", { workspaceId, filename, csv });
            return `Saved ${file} in Downloads.`;
          }} />
      : <TodayEntryControls key={destination}><AppShell destination={destination}
      navigationMode="hash"
      headingDetail={destination === "today" && <TodayDate timeZone={catalog.timeZone} />}
      headingAction={hasEntryAction ? <TodayEntryAction /> : controls}
      workspaceAction={hasEntryAction ? controls : undefined} projectsLink headingRef={element => {
        heading.current = element;
        if (element && focusToday.current) {
          focusToday.current = false;
          element.focus();
        }
      }}>
      {hasEntryAction && <DesktopSync workspaceId={workspaceId} catalog={catalog} timer={timer} authStatus={authStatus} />}
      {destination === "projects" ? <DesktopProjects workspaceId={workspaceId} />
        : destination === "history" ? <History workspaceId={workspaceId} catalog={catalog} desktopDraftScope={desktopDraftScope} {...timer} offline={offline} />
        : destination === "today" ? <Today workspaceId={workspaceId} catalog={catalog} desktopDraftScope={desktopDraftScope} {...timer} local offline={offline} /> : undefined}
    </AppShell></TodayEntryControls>}
  </FirstProjectGate>;
}

function DesktopApp() {
  useEffect(() => {
    const listener = listen("review-sync", () => { window.location.hash = "/history"; });
    return () => { void listener.then(remove => remove(), () => undefined); };
  }, []);
  return <DesktopAuth>
    {(controls, account, offline, authStatus, signOut) => <DesktopWorkspace key={`${account.userId}:${account.workspaceId}`}
      workspaceId={account.workspaceId} userId={account.userId} signOut={signOut} desktopDraftScope={`${account.userId}:${account.workspaceId}:main`} controls={controls} offline={offline} authStatus={authStatus} />}
  </DesktopAuth>;
}

const root = document.getElementById("root");

if (!root) {
  throw new Error("Missing application root");
}

createRoot(root).render(
  <StrictMode>
    <DisplayAppearance />
    {new URLSearchParams(location.search).has("menu-bar") ? <MenuBar /> : <DesktopApp />}
  </StrictMode>,
);
