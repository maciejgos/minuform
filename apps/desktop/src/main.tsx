import { AppShell, type Destination } from "@minuform/ui";
import "@minuform/ui/shell.css";
import { FirstProjectGate, FirstProjectToday } from "@minuform/ui/onboarding";
import { StrictMode, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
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
    {(project, clientName) => <AppShell destination={destination}
      navigationMode="hash" headingAction={controls} projectsLink headingRef={element => {
        heading.current = element;
        if (element && focusToday.current) {
          focusToday.current = false;
          element.focus();
        }
      }}>
      {destination === "projects" ? <DesktopProjects workspaceId={workspaceId} />
        : destination === "today" && project ? <FirstProjectToday project={project} clientName={clientName} /> : undefined}
    </AppShell>}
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
