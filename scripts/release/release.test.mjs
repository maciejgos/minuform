import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { release } from "./release.mjs";
import { connection, evidence } from "./migrate.mjs";

const sha = "a".repeat(40);
const old = "dpl_blue";
const green = "dpl_green";

test("workflow isolates secrets, serializes production and runs CI first", () => {
  const active = readFileSync(".github/workflows/ci.yml", "utf8");
  const workflow = readFileSync("scripts/release/ci.yml.example", "utf8");
  if (active.includes("production:") || ["vercel.json","apps/web/vercel.json"].some(f => existsSync(f) &&
    JSON.parse(readFileSync(f)).git?.deploymentEnabled?.main === false)) assert.equal(active, workflow);
  const [ci, prod] = workflow.split("\n  production:");
  assert.doesNotMatch(ci, /secrets\.|pull_request_target|workflow_run/);
  for (const gate of ["needs: javascript", "environment: production", "github.ref_protected",
    "github.ref == 'refs/heads/main'", "github.repository == 'maciejgos/minuform'",
    "(github.event_name == 'push' || github.event_name == 'workflow_dispatch')",
    "vars.MINUFORM_RELEASES == 'armed'", "group: minuform-production", "cancel-in-progress: false"]) {
    assert.ok(prod.includes(gate));
  }
  assert.match(prod, /mjs prepare[^]*migrate.mjs[^]*mjs ship/);
  assert.doesNotMatch(prod, /uses: (?!actions\/(checkout|setup-node)@[0-9a-f]{40})/);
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

for (const scenario of ["success", "stale", "probe", "changed", "wrong SHA", "post", "lost reply", "delayed", "race", "rollback failure"]) {
  test(scenario, async () => {
    let alias = old;
    const events = [];
    let checks = 0;
    const p = {
      idle: () => true,
      preflight: () => alias,
      current() { if (++checks === 2 && scenario === "stale") throw Error(); },
      stage() { events.push("stage"); return "host"; },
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
    if (scenario === "success") {
      await release(p,sha,old);
      assert.deepEqual(events,["stage","probe","promote","check"]);
    } else {
      await assert.rejects(release(p,sha,old));
      if (["post","lost reply","delayed"].includes(scenario)) assert.deepEqual(events.slice(-2),["rollback","check"]);
      else if (scenario === "rollback failure") assert.equal(events.at(-1),"rollback");
      else if (scenario === "race") assert.equal(alias,"other");
      else assert.ok(!events.includes("promote"));
    }
  });
}
