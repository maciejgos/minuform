import { randomBytes } from "node:crypto";

function guard(ok) {
  if (!ok) throw new Error("Application health check failed");
}

async function request(url, headers) {
  const r = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(8000) });
  guard(r.ok);
  return r;
}

export async function smoke(host, headers, protocol = "https") {
  const spec = await request(`${protocol}://${host}/api/v1/openapi`, headers);
  guard((await spec.json()).info.title === "Minuform API");
  // A well-formed but random desktop credential exercises the session/workspace
  // query without an account. An absent credential would bypass the database.
  const catalog = await fetch(`${protocol}://${host}/api/v1/workspaces/00000000-0000-4000-8000-000000000000/catalog`, {
    headers: { ...headers, Authorization: "Bearer " + randomBytes(32).toString("base64url") },
    redirect: "error", signal: AbortSignal.timeout(8000),
  });
  guard(catalog.status === 401 && (await catalog.json()).error.code === "unauthenticated");
  const page = await request(`${protocol}://${host}/sign-in`, headers);
  guard(page.headers.get("content-type")?.includes("text/html") && (await page.text()).includes("<form"));
}
