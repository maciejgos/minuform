import { z } from "zod";
import { boundedText } from "./agent-body.ts";

// Pinned public client metadata, never a URL supplied by an authorization request.
export const chatGPT = {
  client: "https://chatgpt.com/oauth/client.json",
  redirect: "https://chatgpt.com/connector_platform_oauth_redirect",
  scope: "projects:read",
} as const;

const contains = (value: string) => z.array(z.string()).refine(items => items.includes(value));
const document = z.object({
  client_id: z.literal(chatGPT.client),
  redirect_uris: contains(chatGPT.redirect),
  token_endpoint_auth_methods_supported: contains("none"),
  response_types: contains("code"),
  grant_types: contains("authorization_code"),
});

export async function checkChatGPTClient() {
  try {
    const response = await fetch(chatGPT.client, {
      redirect: "error", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "application/json") return false;
    return document.safeParse(JSON.parse(await boundedText(response) ?? "")).success;
  } catch { return false; }
}
