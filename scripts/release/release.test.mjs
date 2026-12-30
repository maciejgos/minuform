import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import test from "node:test";
import { stageRelease, promoteRelease } from "./release.mjs";
import { connection, evidence } from "./migrate.mjs";

const sha = "a".repeat(40);
const old = "dpl_blue";
const green = "dpl_green";

test("workflow isolates secrets, serializes production and runs CI first", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const [ci, production] = workflow.split("\n  production:");
  assert.doesNotMatch(ci, /secrets\.|pull_request_target|workflow_run/);
  assert.match(workflow, /group:.*minuform-production[\s\S]*cancel-in-progress: false/);
  assert.match(production, /needs: javascript[\s\S]*environment: production\s/);
  for (const gate of ["github.ref_protected", "github.ref == 'refs/heads/main'",
    "github.repository == 'maciejgos/minuform'", "github.event_name == 'workflow_dispatch'",
    "vars.MINUFORM_RELEASES == 'armed'", "inputs.reviewed_sha == github.sha"]) assert.ok(production.includes(gate));
  assert.doesNotMatch(production, /RESTORE_RECEIPT|RELEASE_DB_SESSION_URL|VERCEL_STAGE_TOKEN|uses: (?!actions\/(checkout|setup-node)@[0-9a-f]{40})/);
  assert.match(production, /migrate.mjs --verify-applied[\s\S]*release.mjs prepare[\s\S]*release.mjs stage[\s\S]*migrate.mjs --verify-applied[\s\S]*release.mjs promote/);
});

test("target and fresh owner receipt are bound to this database and release", () => {
  const ref = "b".repeat(20);
  const now = Date.now();
  const receipt = { sha, source: ref, system: "123", destination: "local:" + "c".repeat(32),
    destinationKind: "isolated-local-postgres", verified: true, backupId: "snap", restoreId: "test",
    backupAt: new Date(now-2000), restoredAt: new Date(now-1000) };
  const host = "aws-0-us-east-1.pooler.supabase.com";
  const url = `postgresql://release_maint.${ref}:fake@${host}:5432/postgres`;
  const env = { DB_REF: ref, DB_SYSTEM_ID: "123", DB_ROLE: "release_maint", DB_POOLER_HOST: host,
    GITHUB_SHA: sha, RELEASE_DB_SESSION_URL: url };
  assert.deepEqual(connection(env).ssl, { rejectUnauthorized: true, servername: host, ca: undefined });
  for (const invalid of [url + "?sslmode=disable", url + "#", url.replace(":5432", ":6543"),
    url.replace(":5432", ""), url.replace(host, "db." + ref + ".supabase.co"),
    url.replace("us-east-1", "us-west-1"), url.replace(ref, "d".repeat(20)),
    url.replace("release_maint", "postgres"), url.replace("/postgres", "/other")]) {
    assert.throws(() => connection({ ...env, RELEASE_DB_SESSION_URL: invalid }));
  }
  const verify = patch => evidence({ ...env, RESTORE_RECEIPT: JSON.stringify({...receipt, ...patch}) }, now);
  verify({});
  for (const bad of [{sha:"x"}, {destination:ref}, {destinationKind:"live"}, {source:"d".repeat(20)}, {system:"456"}, {verified:false},
    {backupAt:new Date(now-86400001)}, {restoredAt:new Date(now+1)}]) assert.throws(() => verify(bad));
});

for (const scenario of ["success", "stale", "probe", "changed", "early alias", "stale predecessor", "wrong SHA", "post", "lost reply", "delayed", "race", "rollback failure"]) {
  test(scenario, async () => {
    let alias = old;
    const events = [];
    let checks = 0;
    const p = {
      idle: () => true,
      preflight: () => alias,
      current() { if (++checks === 2 && scenario === "stale") throw Error(); },
      stage() { events.push("stage"); if (scenario === "early alias") alias = green; return "host"; },
      deployment: key => key === old ? {id:old} : { id:green,
        meta:{releaseSha:scenario === "wrong SHA" ? "" : sha, previousDeployment:old} },
      probe() {
        events.push("probe");
        if (scenario === "probe") throw Error();
        if (scenario === "changed") alias = "other";
      },
      live() {
        if (alias === "unavailable") { alias = old; throw Error(); }
        return alias;
      },
      sleep() { if (scenario === "delayed" && alias === old) alias = green; },
      promote(id) {
        events.push("promote"); alias = id;
        if (scenario === "delayed") { alias = "unavailable"; throw Error(); }
        if (scenario === "lost reply") throw Error();
      },
      waitFor: id => assert.equal(alias,id),
      health() {
        events.push("check");
        if (scenario === "race") alias = "other";
        if (alias === green && ["post","rollback failure"].includes(scenario)) throw Error();
      },
      rollback(id) {
        assert.equal(id,old); events.push("rollback");
        if (scenario === "rollback failure") throw Error();
        alias = id;
      },
    };
    async function run() {
      const id = await stageRelease(p, sha, old);
      if (scenario === "stale predecessor") alias = "other";
      await promoteRelease(p, sha, old, id);
    }
    if (scenario === "success") {
      await run();
      assert.deepEqual(events,["stage","probe","probe","promote","check"]);
    } else {
      await assert.rejects(run());
      if (["post","lost reply","delayed"].includes(scenario)) assert.deepEqual(events.slice(-2),["rollback","check"]);
      else if (scenario === "rollback failure") assert.equal(events.at(-1),"rollback");
      else if (scenario === "early alias") {
        assert.equal(alias, green);
        assert.deepEqual(events, ["stage"]);
      } else if (scenario === "race") assert.equal(alias,"other");
      else assert.ok(!events.includes("promote"));
    }
  });
}

test("private operator CLI checks the exact clean checkout and receipt before connecting", () => {
  const tmp = mkdtempSync(join(tmpdir(), "minuform-operator-"));
  const repo = join(tmp, "repo");
  mkdirSync(join(repo, "scripts/release"), { recursive: true });
  mkdirSync(join(repo, "packages/server"), { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  try {
    cpSync("scripts/release/migrate.mjs", join(repo, "scripts/release/migrate.mjs"));
    cpSync("packages/server/drizzle", join(repo, "packages/server/drizzle"), { recursive: true });
    symlinkSync(resolve("node_modules"), join(repo, "node_modules"));
    writeFileSync(join(repo, ".gitignore"), "node_modules\n");
    git("init", "-q");
    git("add", ".");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-qm", "Fixture");
    const head = git("rev-parse", "HEAD");
    const now = Date.now();
    const source = "b".repeat(20);
    const host = "aws-0-us-east-1.pooler.supabase.com";
    const receipt = { sha: head, source, system: "123", destination: "local:" + "c".repeat(32),
      destinationKind: "isolated-local-postgres", verified: true, backupId: "snap", restoreId: "test",
      backupAt: new Date(now - 2000), restoredAt: new Date(now - 1000) };
    const env = { PATH: process.env.PATH, REVIEWED_RELEASE_SHA: head, DB_REF: source, DB_SYSTEM_ID: "123",
      DB_ROLE: "release_maint", DB_POOLER_HOST: host, RESTORE_RECEIPT: JSON.stringify(receipt),
      RELEASE_DB_SESSION_URL: `postgresql://release_maint.${source}:fixture@${host}:5432/postgres` };
    const hook = join(tmp, "block-database.mjs");
    const marker = join(tmp, "connection-attempted");
    writeFileSync(hook, `import pg from ${JSON.stringify(pathToFileURL(resolve("node_modules/pg/esm/index.mjs")).href)};
      import { writeFileSync } from "node:fs";
      pg.Client.prototype.connect = function () {
        writeFileSync(${JSON.stringify(marker)}, JSON.stringify(this.ssl));
        throw new Error("fixture stops before network access");
      };`);
    const run = (patch = {}, cwd = repo) => spawnSync(process.execPath,
      ["--import", hook, join(repo, "scripts/release/migrate.mjs"), "--private"],
      { cwd, env: { ...env, ...patch }, encoding: "utf8" });

    for (const patch of [
      { CI: "true" },
      { REVIEWED_RELEASE_SHA: sha },
      { RESTORE_RECEIPT: "" },
      { RESTORE_RECEIPT: JSON.stringify({ ...receipt, sha }) },
      { RESTORE_RECEIPT: JSON.stringify({ ...receipt, backupAt: new Date(now - 90000000) }) },
      { RELEASE_DB_SESSION_URL: env.RELEASE_DB_SESSION_URL.replace(":5432", ":6543") },
    ]) {
      assert.equal(run(patch).status, 1);
      assert.equal(existsSync(marker), false);
    }
    assert.equal(run({}, tmp).status, 1);
    writeFileSync(join(repo, "unexpected.txt"), "dirty");
    assert.equal(run().status, 1);
    unlinkSync(join(repo, "unexpected.txt"));
    const tracked = "scripts/release/migrate.mjs";
    git("update-index", "--assume-unchanged", tracked);
    assert.equal(run().status, 1);
    git("update-index", "--no-assume-unchanged", tracked);
    assert.equal(existsSync(marker), false);

    const admitted = run();
    assert.equal(admitted.status, 1);
    assert.match(admitted.stderr, /^Schema gate failed/);
    assert.deepEqual(JSON.parse(readFileSync(marker)), { rejectUnauthorized: true, servername: host });
    assert.doesNotMatch(admitted.stderr, /fixture|supabase|release_maint/);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
