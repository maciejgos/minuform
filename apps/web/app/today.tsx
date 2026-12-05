"use client";

import { AppShell } from "@minuform/ui";
import { FirstProjectGate } from "@minuform/ui/onboarding";
import { Today, TodayDate, TodayEntryAction, TodayEntryControls } from "@minuform/ui/today";
import "@minuform/ui/today.css";
import { useWebTimer } from "./timer";
import { useRef, type ComponentProps, type ReactNode } from "react";
import { useWebCatalog } from "./projects/projects";

export function WebToday({ workspaceId, accountControls, initialCatalog }: {
  workspaceId: string;
  accountControls: ReactNode;
  initialCatalog: ComponentProps<typeof FirstProjectGate>["initialCatalog"];
}) {
  const transport = useWebCatalog(workspaceId);
  const focusToday = useRef(false);
  const timer = useWebTimer(workspaceId);

  return <FirstProjectGate transport={transport} initialCatalog={initialCatalog} accountControls={accountControls}
    onComplete={() => { focusToday.current = true; }}>
    {catalog => <TodayEntryControls><AppShell projectsLink destination="today" headingDetail={<TodayDate timeZone={catalog.timeZone} />}
      headingAction={<TodayEntryAction />} workspaceAction={accountControls}
      headingRef={element => {
      if (element && focusToday.current) {
        focusToday.current = false;
        element.focus();
      }
    }}>
      <Today workspaceId={workspaceId} catalog={catalog} transport={timer} />
    </AppShell></TodayEntryControls>}
  </FirstProjectGate>;
}
