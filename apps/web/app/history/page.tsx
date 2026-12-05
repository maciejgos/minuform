import { redirect } from "next/navigation";
import { getCatalogService, requireWebAccount } from "../auth";
import { SignOut } from "../sign-out";
import { WebHistory } from "./history";

export default async function HistoryPage() {
  const { userId, workspaceId } = await requireWebAccount();
  const catalog = await getCatalogService().list(userId, workspaceId);
  if ("records" in catalog && !catalog.records.some(record => record.kind === "project")) redirect("/");
  const initialCatalog = "error" in catalog ? { message: catalog.error.message } : catalog;
  return <WebHistory key={workspaceId} workspaceId={workspaceId} initialCatalog={initialCatalog} accountControls={<><a href="/settings">Settings</a><SignOut /></>} />;
}
