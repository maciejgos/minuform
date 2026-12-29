import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { readMigrationFiles } from "drizzle-orm/migrator";
import pg from "pg";

const approved = "8ea7a431f1ca8647d32d07cdd8d420cbfc1e927426e75b9aa863411251178816";
function requireSafe(ok) {
  if (!ok) throw new Error("Migration gate failed");
}

export function connection(env) {
  const url = new URL(env.DATABASE_URL_UNPOOLED);
  requireSafe(/^[a-z0-9]{20}$/.test(env.DB_REF) &&
    url.hostname === `db.${env.DB_REF}.supabase.co` &&
    url.protocol === "postgresql:" && (!url.port || url.port === "5432") &&
    url.pathname === "/postgres" && !url.search && !url.hash && url.username && url.password);
  return {
    host: url.hostname, port: 5432, database: "postgres",
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    ssl: { rejectUnauthorized: true, ca: env.DATABASE_CA_CERT || undefined },
    connectionTimeoutMillis: 10000, statement_timeout: 15000,
  };
}

// Owner attestation from a protected environment, never from a dispatch input.
export function evidence(env, now = Date.now()) {
  const a = JSON.parse(env.RESTORE_RECEIPT);
  const backup = Date.parse(a.backupAt);
  const restored = Date.parse(a.restoredAt);
  requireSafe(/^[a-f0-9]{40}$/.test(a.sha) && a.sha === env.GITHUB_SHA &&
    a.source === env.DB_REF && a.system === env.DB_SYSTEM_ID &&
    /^[a-z0-9]{20}$/.test(a.destination) && a.source !== a.destination &&
    [a.backupId, a.restoreId].every(s => typeof s === "string" && s.trim().length >= 4) &&
    a.verified === true && now - backup <= 86400000 && backup < restored && restored <= now);
}

export async function expand(client, system, beforeWrite) {
  const migrations = readMigrationFiles({ migrationsFolder: "packages/server/drizzle" });
  requireSafe(createHash("sha256").update(JSON.stringify(migrations)).digest("hex") === approved);
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'; SET LOCAL search_path=public");
    const { rows: [identity] } = await client.query(
      "SELECT system_identifier::text AS id, pg_try_advisory_xact_lock(210007) AS locked FROM pg_control_system()");
    requireSafe(identity.locked && identity.id === system);
    await client.query("LOCK TABLE drizzle.__drizzle_migrations IN SHARE ROW EXCLUSIVE MODE");
    async function ledger() {
      const { rows } = await client.query(
        "SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id LIMIT 10");
      requireSafe([7, 9].includes(rows.length) && rows.every((r, i) =>
        r.hash === migrations[i].hash && String(r.created_at) === String(migrations[i].folderMillis)));
      return rows.length;
    }
    if (await ledger() === 7) {
      await beforeWrite();
      for (const m of migrations.slice(7)) {
        for (const sql of m.sql) await client.query(sql);
        await client.query("INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES ($1,$2)",
          [m.hash, m.folderMillis]);
      }
    }
    requireSafe(await ledger() === 9);
    const { rows: [schema] } = await client.query(`
      SELECT to_regclass('public.agent_usage') IS NOT NULL AND
        to_regclass('public.agent_limits') IS NOT NULL AND
        to_regclass('public.agent_grants') IS NOT NULL AND
        to_regclass('public.agent_grants_expiry') IS NOT NULL AND
        (SELECT count(*) FROM pg_constraint WHERE convalidated AND
         (conrelid, conname) IN (
          ('public.agent_usage'::regclass, 'agent_usage_user_id_users_id_fk'),
          ('public.agent_grants'::regclass, 'agent_grants_session_id_sessions_id_fk'),
          ('public.agent_grants'::regclass, 'agent_grants_consent_hash_unique'),
          ('public.agent_grants'::regclass, 'agent_grants_code_hash_unique'),
          ('public.agent_grants'::regclass, 'agent_grants_token_hash_unique'))) = 5 AS ok`);
    requireSafe(schema.ok);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  try {
    const { current } = await import("./release.mjs");
    await current();
    const client = new pg.Client(connection(env));
    client.on("error", () => { process.exitCode = 1; });
    await client.connect();
    try {
      await expand(client, env.DB_SYSTEM_ID, async () => {
        evidence(env);
        await current();
      });
    } finally { await client.end(); }
    console.log("Approved schema verified");
  } catch {
    console.error("Schema gate failed. Inspect target, restore evidence and ledger before retry.");
    process.exitCode = 1;
  }
}
