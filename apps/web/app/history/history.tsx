"use client";

import { AppShell } from "@minuform/ui";
import { History } from "@minuform/ui/history";
import "@minuform/ui/history.css";
import { FirstProjectGate } from "@minuform/ui/onboarding";
import { TodayEntryAction, TodayEntryControls } from "@minuform/ui/today";
import "@minuform/ui/today.css";
import type { ComponentProps, ReactNode } from "react";
import { useWebCatalog } from "../projects/projects";
import { useWebTimer } from "../timer";

export function WebHistory({ workspaceId, initialCatalog, accountControls }: {
  workspaceId: string;
  initialCatalog: ComponentProps<typeof FirstProjectGate>["initialCatalog"];
  accountControls: ReactNode;
}) {
  const catalogs = useWebCatalog(workspaceId);
  const transport = useWebTimer(workspaceId);
  return <FirstProjectGate transport={catalogs} initialCatalog={initialCatalog} accountControls={accountControls}>
    {catalog => <TodayEntryControls>
      <AppShell projectsLink destination="history" headingAction={<TodayEntryAction />} workspaceAction={accountControls}>
        <History workspaceId={workspaceId} catalog={catalog} transport={transport} />
      </AppShell>
    </TodayEntryControls>}
  </FirstProjectGate>;
}
