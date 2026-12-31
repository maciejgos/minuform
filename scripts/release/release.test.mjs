import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import test from "node:test";
import { connection, evidence } from "./migrate.mjs";

const sha = "a".repeat(40);
test("GitHub CI uses disposable PostgreSQL and carries no deployment secrets", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  assert.match(workflow, /pull_request:/);
  assert.match(workflow, /127.0.0.1:5432/);
  assert.doesNotMatch(workflow, /secrets\.|workflow_dispatch|pull_request_target|workflow_run|environment:/);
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

test("Vercel Build Command runs Next only after the production guard passes", () => {
  const tmp = mkdtempSync(join(tmpdir(), "minuform-build-"));
  try {
    for (const path of ["apps/web", "scripts/release", "packages/server", "node_modules/.bin"]) {
      mkdirSync(join(tmp, path), { recursive: true });
    }
    for (const path of ["apps/web/package.json", "scripts/release/migrate.mjs"]) cpSync(path, join(tmp, path));
    for (const name of ["pg", "drizzle-orm"]) symlinkSync(resolve("node_modules", name), join(tmp, "node_modules", name));
    cpSync("packages/server/drizzle", join(tmp, "packages/server/drizzle"), { recursive: true });
    writeFileSync(join(tmp, "node_modules/.bin/next"), '#!/bin/sh\necho "fixture Next executed"\n', { mode: 0o755 });
    const hook = join(tmp, "fetch.mjs");
    writeFileSync(hook, `import {readMigrationFiles} from "drizzle-orm/migrator";
      globalThis.fetch = async (url, request) => {
        if (url !== "https://api.supabase.com/v1/projects/" + "b".repeat(20) + "/database/query/read-only" ||
            request.method !== "POST") throw new Error("Unexpected network request");
        console.log("fixture metadata requested");
        const ledger = readMigrationFiles({migrationsFolder:"packages/server/drizzle"}).map(
          m => ({hash:m.hash, created_at:String(m.folderMillis)}));
        if (process.env.FIXTURE_PENDING) ledger.splice(10);
        return Response.json([{ system:"123",database:"postgres",role:"supabase_read_only_user",ledger,
          ok:true,exposed:false,columns:[
            {relname:"agent_grants",signature:"id:uuid!,session_id:uuid!,client_id:text!,redirect_uri:text!,resource:text!,scope:text[]!,challenge:text!,state:text!,consent_hash:text,code_hash:text,consumed:integer!,token_hash:text,expires_at:timestamp with time zone!"},
            {relname:"agent_limits",signature:"bucket:integer!,minute:timestamp with time zone!,calls:integer!"},
            {relname:"agent_usage",signature:"user_id:uuid!,minute:timestamp with time zone!,calls:integer!"},
            {relname:"agent_refresh_tokens",signature:"token_hash:text!,grant_id:uuid!,generation:integer!,used:boolean!,expires_at:timestamp with time zone!"},
            {relname:"agent_actions",signature:"id:uuid!,grant_id:uuid!,action:text!,args:jsonb!,expires_at:timestamp with time zone!,result:jsonb"}
          ]}]);
      };`);
    const env = { PATH: process.env.PATH, NODE_OPTIONS: "--import " + pathToFileURL(hook).href,
      VERCEL: "1", VERCEL_ENV: "production", VERCEL_TARGET_ENV: "production",
      VERCEL_GIT_PROVIDER: "github", VERCEL_GIT_REPO_OWNER: "maciejgos", VERCEL_GIT_REPO_SLUG: "minuform",
      VERCEL_GIT_REPO_ID: "1476644946", VERCEL_GIT_COMMIT_REF: "main",
      VERCEL_GIT_COMMIT_SHA: sha, DB_REF: "b".repeat(20), DB_SYSTEM_ID: "123", SUPABASE_READ_TOKEN: "fixture" };
    const run = (patch = {}) => spawnSync("npm", ["run", "build:vercel"], {
      cwd: join(tmp, "apps/web"), env: { ...env, ...patch }, encoding: "utf8",
    });
    const ready = run();
    assert.equal(ready.status, 0, ready.stderr);
    assert.match(ready.stdout, /fixture metadata requested[\s\S]*no-op[\s\S]*fixture Next executed/);
    const pending = run({ FIXTURE_PENDING: "1" });
    assert.equal(pending.status, 1);
    assert.match(pending.stdout, /fixture metadata requested/);
    assert.doesNotMatch(pending.stdout, /fixture Next executed/);
    for (const patch of [
      { VERCEL: "" }, { VERCEL_ENV: "" }, { VERCEL_TARGET_ENV: "" }, { VERCEL_GIT_COMMIT_REF: "feature" },
      { VERCEL_GIT_COMMIT_SHA: "" }, { VERCEL_GIT_REPO_ID: "1" }, { SUPABASE_READ_TOKEN: "" },
    ]) {
      const result = run(patch);
      assert.equal(result.status, 1);
      assert.doesNotMatch(result.stdout, /fixture metadata requested|fixture Next executed/);
    }
    const preview = run({ VERCEL_ENV: "preview", VERCEL_TARGET_ENV: "preview" });
    assert.equal(preview.status, 0, preview.stderr);
    assert.match(preview.stdout, /fixture Next executed/);
    assert.doesNotMatch(preview.stdout, /fixture metadata requested/);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
