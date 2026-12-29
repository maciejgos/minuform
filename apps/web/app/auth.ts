import { accountService } from "@minuform/server/account";
import { syncService } from "@minuform/server/sync";

import { timerService } from "@minuform/server/timer";
import { catalogService } from "@minuform/server/catalog";

import { workspaceService } from "@minuform/server";
import { googleProvider } from "@minuform/server/google";
import { authService, secretPattern } from "@minuform/server/auth";
import { connectDatabase } from "@minuform/server/database";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

const localAuth = () => process.env.NODE_ENV === "development"
  && /^http:\/\/localhost(?::[0-9]+)?$/.test(process.env.MINUFORM_PUBLIC_ORIGIN ?? "");

export function authCookie(name: string) {
  return `${localAuth() ? "minuform-local-" : "__Host-minuform-"}${name}`;
}

export function authCookieOptions(maxAge: number) {
  return { secure: !localAuth(), httpOnly: true, path: "/", sameSite: "lax", maxAge } as const;
}

let database: ReturnType<typeof connectDatabase>["db"] | undefined;

export function getDatabase() {
  if (!process.env.DATABASE_URL) throw new Error("Database is not configured");
  return database ??= connectDatabase(process.env.DATABASE_URL, process.env.DATABASE_CA_CERT).db;
}

export function getAuth() {
  return authService(getDatabase());
}

export function getWorkspaceService() {
  return workspaceService(getDatabase());
}

export function sameOrigin(request: Request) {
  const origin = process.env.MINUFORM_PUBLIC_ORIGIN;
  return !!origin && request.headers.get("origin") === origin;
}

export function desktopToken(request: Request) {
  return request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
}

export async function requestAccount(request: Request) {
  if (request.headers.has("authorization")) {
    const token = desktopToken(request);
    if (token) {
      const account = await getAuth().current(token, "desktop");
      if (account) return { ...account, kind: "desktop" } as const;
    }
  } else {
    const account = await webAccount();
    if (account) return { ...account, kind: "web" } as const;
  }
}

export function getProvider() {
  return googleProvider(process.env);
}

export async function webAccount() {
  const secret = (await cookies()).get(authCookie("session"))?.value;
  if (secret && secretPattern.test(secret)) return getAuth().current(secret, "web");
}

export async function requireWebAccount() {
  const account = await webAccount();
  if (!account) redirect("/sign-in");
  return account;
}

export function getCatalogService() {
  return catalogService(getDatabase());
}

export async function requireOnboardedWebAccount() {
  const account = await requireWebAccount();
  const catalog = await getCatalogService().list(account.userId, account.workspaceId);
  if ("records" in catalog && !catalog.records.some(record => record.kind === "project")) redirect("/");
  return account;
}

export function getTimerService() {
  return timerService(getDatabase());
}

export function getSyncService() {
  return syncService(getDatabase());
}

export function getAccountService() {
  return accountService(getDatabase());
}

export async function requestSession(request: Request) {
  const desktop = request.headers.has("authorization");
  const secret = desktop ? desktopToken(request) : (await cookies()).get(authCookie("session"))?.value;
  if (secret && secretPattern.test(secret)) return getAuth().authenticatedSession(secret, desktop ? "desktop" : "web");
}
