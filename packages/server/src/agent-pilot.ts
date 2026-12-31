import { chatGPT } from "./chatgpt-client.ts";

export const writeScopes = {
  create_client: "clients:create",
  create_project: "projects:create",
  start_timer: "timer:start",
  stop_timer: "timer:stop",
} as const;

export function pilotScopes(writes: boolean): readonly string[] {
  return writes ? [chatGPT.scope, "clients:read", "timer:read", ...Object.values(writeScopes)] : [chatGPT.scope];
}

export function validPilotScopes(writes: boolean, scopes: string[]) {
  const allowed = pilotScopes(writes);
  return scopes.length > 0 && new Set(scopes).size === scopes.length && scopes.every(scope => allowed.includes(scope));
}
