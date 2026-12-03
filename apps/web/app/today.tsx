"use client";

import { AppShell } from "@minuform/ui";
import { FirstProjectGate, FirstProjectToday } from "@minuform/ui/onboarding";
import { useRef, type ComponentProps, type ReactNode } from "react";
import { useWebCatalog } from "./projects/projects";

export function WebToday({ workspaceId, accountControls, initialCatalog }: {
  workspaceId: string;
  accountControls: ReactNode;
  initialCatalog: ComponentProps<typeof FirstProjectGate>["initialCatalog"];
}) {
  const transport = useWebCatalog(workspaceId);
  const focusToday = useRef(false);

  return <FirstProjectGate transport={transport} initialCatalog={initialCatalog} accountControls={accountControls}
    onComplete={() => { focusToday.current = true; }}>
    {(project, clientName) => <AppShell projectsLink destination="today" headingRef={element => {
      if (element && focusToday.current) {
        focusToday.current = false;
        element.focus();
      }
    }}>
      {project && <FirstProjectToday project={project} clientName={clientName} />}
    </AppShell>}
  </FirstProjectGate>;
}
