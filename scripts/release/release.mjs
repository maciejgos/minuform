import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const team = "team_duwVpWnYUlmh7w1NN7zw1gE1";
const project = "prj_Y0872CZHmPVDc1gXhXabCnJA9NzN";
const domain = "minuform.vercel.app";
const repo = "maciejgos/minuform";
const env = process.env;
function guard(ok) {
  if (!ok) throw new Error("Release gate failed");
}

async function request(url, headers = {}, method = "GET") {
  const r = await fetch(url, { method, headers, redirect: "error", signal: AbortSignal.timeout(8000) });
  guard(r.ok);
  return r;
}

export async function current() {
  guard(env.GITHUB_REPOSITORY === repo && env.GITHUB_REF === "refs/heads/main" &&
    env.GITHUB_REF_PROTECTED === "true" && ["push", "workflow_dispatch"].includes(env.GITHUB_EVENT_NAME) &&
    env.CUTOVER === "main-git-disabled" && /^[a-f0-9]{40}$/.test(env.GITHUB_SHA));
  const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const ref = await request(`https://api.github.com/repos/${repo}/git/ref/heads/main`,
    { Authorization: `Bearer ${env.GH_TOKEN}`, "Cache-Control": "no-cache" });
  guard(head === env.GITHUB_SHA && head === (await ref.json()).object.sha);
}

export async function reviewedMain() {
  guard(env.GITHUB_EVENT_NAME === "workflow_dispatch" && env.REVIEWED_SHA === env.GITHUB_SHA);
  await current();
}

async function api(path, method) {
  const url = new URL("https://api.vercel.com" + path);
  url.searchParams.set("teamId", team);
  const r = await request(url, { Authorization: `Bearer ${env.VERCEL_TOKEN}` }, method);
  if (!method) return r.json();
}

function deploymentId(id) {
  guard(/^dpl_[A-Za-z0-9]+$/.test(id));
  return id;
}

async function live() {
  const a = await api(`/v4/aliases/${domain}?projectId=${project}`);
  guard(a.alias === domain && a.projectId === project);
  return deploymentId(a.deploymentId);
}

async function deployment(key) {
  const d = await api("/v13/deployments/" + encodeURIComponent(key));
  guard(d.projectId === project && d.ownerId === team && d.target === "production" &&
    d.readyState === "READY" && /^minuform-[a-z0-9-]+\.vercel\.app$/.test(d.url) && (d.id === key || d.url === key));
  deploymentId(d.id);
  return d;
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

async function idle() {
  const state = await api(`/v9/projects/${project}?rollbackInfo=true`);
  guard(state.id === project && state.accountId === team && "lastAliasRequest" in state);
  return state.lastAliasRequest === null ||
    ["succeeded", "failed", "skipped"].includes(state.lastAliasRequest.jobStatus);
}

async function preflight() {
  await current();
  const p = await api("/v9/projects/" + project);
  guard(p.id === project && p.accountId === team && p.link.type === "github" &&
    String(p.link.repoId) === "1476644946" && p.link.productionBranch === "main" &&
    p.autoAssignCustomDomains === false && env.VERCEL_BYPASS);
  guard(!p.rootDirectory || p.rootDirectory === "apps/web");
  const config = JSON.parse(readFileSync(join(p.rootDirectory || ".", "vercel.json"), "utf8"));
  guard(config.git.deploymentEnabled.main === false);
  guard(await idle());
  const previous = await deployment(await live());
  await smoke(domain);
  guard(await live() === previous.id);
  return previous.id;
}

function stage(previous) {
  const cwd = mkdtempSync(join(tmpdir(), "minuform-"));
  const archive = execFileSync("git", ["archive", env.GITHUB_SHA], { maxBuffer: 128 << 20 });
  execFileSync("tar", ["-xf", "-"], { cwd, input: archive });
  const url = execFileSync(join(env.RUNNER_TEMP, "vercel"), [
    "deploy", "--prod", "--skip-domain", "--yes", "--meta", "releaseSha=" + env.GITHUB_SHA,
    "--meta", "previousDeployment=" + previous,
  ], {
    cwd, timeout: 600000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { HOME: env.HOME, PATH: env.PATH, VERCEL_TOKEN: env.VERCEL_TOKEN,
      VERCEL_ORG_ID: team, VERCEL_PROJECT_ID: project, VERCEL_TELEMETRY_DISABLED: "1", CI: "1" },
  }).trim();
  guard(/^https:\/\/minuform-[a-z0-9-]+\.vercel\.app\/?$/.test(url));
  return new URL(url).hostname;
}

async function waitFor(id) {
  const until = Date.now() + 190000;
  while (Date.now() < until) {
    if (await idle() && await live() === id) return;
    await sleep(2000);
  }
  throw new Error("Unconfirmed domain");
}

const provider = {
  current, preflight, live, deployment, stage, waitFor, sleep, idle,
  probe: host => smoke(host, { "x-vercel-protection-bypass": env.VERCEL_BYPASS }),
  health: () => smoke(domain),
  promote: id => api(`/v10/projects/${project}/promote/${id}`, "POST"),
  rollback: id => api(`/v1/projects/${project}/rollback/${id}`, "POST"),
};

class StagingAliasChanged extends Error {}

async function requireStagingPredecessor(p, previous) {
  if (!await p.idle() || await p.live() !== previous) throw new StagingAliasChanged();
}

export async function stageRelease(p, sha, previous) {
  guard(await p.preflight() === deploymentId(previous));
  await p.current();
  const host = await p.stage(previous);
  const candidate = await p.deployment(host);
  checkedCandidate(candidate, sha, previous);
  await requireStagingPredecessor(p, previous);
  await p.probe(host);
  await requireStagingPredecessor(p, previous);
  guard(await p.preflight() === previous);
  return candidate.id;
}

function checkedCandidate(candidate, sha, previous) {
  deploymentId(candidate.id);
  guard(candidate.id !== previous && candidate.meta.releaseSha === sha &&
    candidate.meta.previousDeployment === previous);
}

export async function promoteRelease(p, sha, previous, id) {
  guard(await p.preflight() === deploymentId(previous));
  const candidate = await p.deployment(deploymentId(id));
  checkedCandidate(candidate, sha, previous);
  guard(candidate.id === id);
  await p.probe(candidate.url);
  await p.current();
  guard(await p.idle() && await p.live() === previous);
  try {
    await p.promote(candidate.id);
    await p.waitFor(candidate.id);
    await p.health();
    guard(await p.live() === candidate.id);
    console.log("Canonical deployment verified", candidate.id, sha);
  } catch {
    // A lost response is not proof that promotion failed.
    const deadline = Date.now() + 190000;
    while (Date.now() < deadline) {
      let observed;
      try { if (await p.idle()) observed = await p.live(); } catch { /* transient lookup failure */ }
      if (!observed || observed === previous) {
        await p.sleep(2000);
        continue;
      }
      guard(observed === candidate.id);
      await p.deployment(previous);
      guard(await p.live() === candidate.id);
      await p.rollback(previous);
      await p.waitFor(previous);
      await p.health();
      guard(await p.live() === previous);
      console.log("Previous deployment restored", previous);
      break;
    }
    throw new Error("Promotion or verification failed");
  }
}

if (import.meta.main) {
  try {
    await reviewedMain();
    if (process.argv[2] === "prepare") {
      console.log("previous=" + await preflight());
    } else if (process.argv[2] === "stage") {
      guard(env.GITHUB_STEP_SUMMARY);
      const candidate = await stageRelease(provider, env.GITHUB_SHA, env.PREVIOUS);
      appendFileSync(env.GITHUB_STEP_SUMMARY, [
        "### Production candidate verified", "",
        `- Reviewed SHA: \`${env.GITHUB_SHA}\``,
        `- Candidate: \`${candidate}\``,
        `- Canonical predecessor: \`${env.PREVIOUS}\``,
        "- Protected deployment probes passed and the canonical domain still points to the predecessor.", "",
      ].join("\n"));
      console.log("candidate=" + candidate);
    } else {
      guard(process.argv[2] === "promote");
      await promoteRelease(provider, env.GITHUB_SHA, env.PREVIOUS, env.CANDIDATE);
    }
  } catch (error) {
    if (error instanceof StagingAliasChanged) {
      console.error("Staging detected an unexpected canonical assignment or pending domain job. Disarm and reconcile in Vercel before retrying.");
    }
    console.error("Release stopped. Verify canonical assignment and health in Vercel before retrying.");
    process.exitCode = 1;
  }
}
