import { AppShell, type Destination } from "@minuform/ui";
import "@minuform/ui/shell.css";
import { FirstProjectGate } from "@minuform/ui/onboarding";
import { Today, TodayDate, TodayEntryAction, TodayEntryControls } from "@minuform/ui/today";
import "@minuform/ui/today.css";
import type { TimerTransport } from "@minuform/contracts";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { StrictMode, useCallback, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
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

function DesktopWorkspace({ workspaceId, controls, offline }: {
  workspaceId: string;
  controls: ReactNode;
  offline: boolean;
}) {
  const transport = useDesktopCatalog(workspaceId);
  const timer = useMemo<TimerTransport>(() => ({
    read: day => invoke("timer_request", { workspaceId, day }),
    execute: (command, key) => invoke("timer_request", { workspaceId, mutation: { command, key } }),
  }), [workspaceId]);
  const subscribe = useCallback((refresh: () => void) => {
    let disposed = false;
    const subscription = listen<string>("timer-changed", ({ payload }) => {
      if (!disposed && payload === workspaceId) refresh();
    });
    void subscription.catch(() => undefined);
    return () => {
      disposed = true;
      void subscription.then(remove => remove(), () => undefined);
    };
  }, [workspaceId]);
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

  return <FirstProjectGate transport={transport} offline={offline} today={destination === "today"} accountControls={controls} onComplete={() => {
    focusToday.current = true;
    window.location.hash = "/today";
  }}>
    {catalog => <TodayEntryControls key={destination}><AppShell destination={destination}
      navigationMode="hash"
      headingDetail={destination === "today" && <TodayDate timeZone={catalog.timeZone} />}
      headingAction={destination === "today" ? <TodayEntryAction /> : controls}
      workspaceAction={destination === "today" ? controls : undefined} projectsLink headingRef={element => {
        heading.current = element;
        if (element && focusToday.current) {
          focusToday.current = false;
          element.focus();
        }
      }}>
      {destination === "projects" ? <DesktopProjects workspaceId={workspaceId} />
        : destination === "today" ? <Today workspaceId={workspaceId} catalog={catalog} transport={timer} local offline={offline} subscribe={subscribe} /> : undefined}
    </AppShell></TodayEntryControls>}
  </FirstProjectGate>;
}

function DesktopApp() {
  return <DesktopAuth>
    {(controls, account, offline) => <DesktopWorkspace key={account.workspaceId}
      workspaceId={account.workspaceId} controls={controls} offline={offline} />}
  </DesktopAuth>;
}

const root = document.getElementById("root");

if (!root) {
  throw new Error("Missing application root");
}

createRoot(root).render(
  <StrictMode>
    <DesktopApp />
  </StrictMode>,
);
