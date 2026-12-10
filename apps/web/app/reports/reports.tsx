"use client";

import { FirstProjectGate } from "@minuform/ui/onboarding";
import { Reports } from "@minuform/ui/reports";
import "@minuform/ui/reports.css";
import type { ComponentProps, ReactNode } from "react";
import { useWebCatalog } from "../projects/projects";
import { useWebTimer } from "../timer";

export function WebReports({ workspaceId, initialCatalog, accountControls }: {
  workspaceId: string;
  initialCatalog: ComponentProps<typeof FirstProjectGate>["initialCatalog"];
  accountControls: ReactNode;
}) {
  const catalogs = useWebCatalog(workspaceId);
  const transport = useWebTimer(workspaceId);
  return <FirstProjectGate transport={catalogs} initialCatalog={initialCatalog} accountControls={accountControls}>
    {catalog => <Reports catalog={catalog} transport={transport} />}
  </FirstProjectGate>;
}
