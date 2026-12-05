import { AppShell, type Destination } from "@minuform/ui";
import "@minuform/ui/shell.css";
import { FirstProjectGate } from "@minuform/ui/onboarding";
import { Today, TodayDate, TodayEntryAction, TodayEntryControls } from "@minuform/ui/today";
import "@minuform/ui/today.css";
import { History } from "@minuform/ui/history";
import "@minuform/ui/history.css";
import { StrictMode, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { listen } from "@tauri-apps/api/event";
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
  return route === "history" || route === "reports" || route === "projects" ? route : "today";
}

function DesktopWorkspace({ workspaceId, desktopDraftScope, controls, offline, authStatus }: {
  workspaceId: string;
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

  const hasEntryAction = destination === "today" || destination === "history";
  return <FirstProjectGate transport={transport} offline={offline} today={destination === "today"} accountControls={controls} onComplete={() => {
    focusToday.current = true;
    window.location.hash = "/today";
  }}>
    {catalog => <TodayEntryControls key={destination}><AppShell destination={destination}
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
    {(controls, account, offline, authStatus) => <DesktopWorkspace key={`${account.userId}:${account.workspaceId}`}
      workspaceId={account.workspaceId} desktopDraftScope={`${account.userId}:${account.workspaceId}:main`} controls={controls} offline={offline} authStatus={authStatus} />}
  </DesktopAuth>;
}

const root = document.getElementById("root");

if (!root) {
  throw new Error("Missing application root");
}

createRoot(root).render(
  <StrictMode>
    {new URLSearchParams(location.search).has("menu-bar") ? <MenuBar /> : <DesktopApp />}
  </StrictMode>,
);
