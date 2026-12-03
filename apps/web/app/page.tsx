import "@minuform/ui/projects.css";
import { getCatalogService, requireWebAccount } from "./auth";
import { SignOut } from "./sign-out";
import { WebToday } from "./today";

export default async function TodayPage() {
  const { userId, workspaceId } = await requireWebAccount();
  const catalog = await getCatalogService().list(userId, workspaceId);
  const initialCatalog = "error" in catalog ? { message: catalog.error.message }
    : { records: catalog.records.filter(record => record.kind === "project" || record.kind === "client") };
  return <WebToday key={workspaceId} workspaceId={workspaceId} initialCatalog={initialCatalog} accountControls={<SignOut />} />;
}
