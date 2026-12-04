"use client";

import { AppShell } from "@minuform/ui";
import { FirstProjectGate } from "@minuform/ui/onboarding";
import { Today, TodayDate, TodayEntryAction } from "@minuform/ui/today";
import "@minuform/ui/today.css";
import type { TimerTransport } from "@minuform/contracts";
import { useMemo, useRef, type ComponentProps, type ReactNode } from "react";
import { useWebCatalog } from "./projects/projects";

export function WebToday({ workspaceId, accountControls, initialCatalog }: {
  workspaceId: string;
  accountControls: ReactNode;
  initialCatalog: ComponentProps<typeof FirstProjectGate>["initialCatalog"];
}) {
  const transport = useWebCatalog(workspaceId);
  const focusToday = useRef(false);
  const timer = useMemo<TimerTransport>(() => {
    const endpoint = `/api/v1/workspaces/${workspaceId}/timer`;
    return {
      async read({ startMs, endMs }) {
        const response = await fetch(`${endpoint}?startMs=${startMs}&endMs=${endMs}`, { cache: "no-store" });
        return response.json();
      },
      async execute(command, key) {
        const response = await fetch(`${endpoint}/${command.action}`, {
          method: "POST",
          signal: AbortSignal.timeout(12_000),
          headers: { "content-type": "application/json", "idempotency-key": key },
          body: JSON.stringify(command),
        });
        return response.json();
      },
    };
  }, [workspaceId]);

  return <FirstProjectGate transport={transport} initialCatalog={initialCatalog} accountControls={accountControls}
    onComplete={() => { focusToday.current = true; }}>
    {catalog => <AppShell projectsLink destination="today" headingDetail={<TodayDate timeZone={catalog.timeZone} />}
      headingAction={<TodayEntryAction />} workspaceAction={accountControls}
      headingRef={element => {
      if (element && focusToday.current) {
        focusToday.current = false;
        element.focus();
      }
    }}>
      <Today workspaceId={workspaceId} catalog={catalog} transport={timer} />
    </AppShell>}
  </FirstProjectGate>;
}
