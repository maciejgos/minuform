import { AppShell, type Destination } from "@minuform/ui";
import "@minuform/ui/shell.css";
import { StrictMode, useEffect, useRef, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { DesktopAuth } from "./auth";
import { DesktopProjects } from "./projects";

function subscribeToNavigation(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function getDestination(): Destination {
  const route = window.location.hash.slice(2);
  return route === "history" || route === "reports" || route === "projects" ? route : "today";
}

function DesktopApp() {
  const destination = useSyncExternalStore(subscribeToNavigation, getDestination);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousDestination = useRef(destination);

  useEffect(() => {
    if (previousDestination.current !== destination) {
      previousDestination.current = destination;
      heading.current?.focus();
    }
  }, [destination]);

  return (
    <DesktopAuth>
      {(controls, account) => <AppShell key={account.userId} destination={destination}
        navigationMode="hash" headingRef={heading} headingAction={controls} projectsLink>
          {destination === "projects" ? <DesktopProjects workspaceId={account.workspaceId} /> : undefined}
        </AppShell>}
    </DesktopAuth>
  );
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
