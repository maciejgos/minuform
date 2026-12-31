import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { readMigrationFiles } from "drizzle-orm/migrator";
import pg from "pg";

const approved = "6f27d1b8e15ba4298ff33b9b26953a0b91bd2ffb8e2311d19c0f2f65d7f126bc";
function requireSafe(ok) {
  if (!ok) throw new Error("Migration gate failed");
}

export function connection(env) {
  const url = new URL(env.RELEASE_DB_SESSION_URL);
  const { DB_REF, DB_ROLE, DB_POOLER_HOST, DB_SYSTEM_ID } = env;
  requireSafe(/^[a-z0-9]{20}$/.test(DB_REF ?? "") &&
    /^[a-z_][a-z0-9_]{0,62}$/.test(DB_ROLE ?? "") &&
    !/^(postgres$|supabase_|pg_|anon$|authenticated$|service_role$)/.test(DB_ROLE) &&
    /^aws-[0-9]+-[a-z]+-[a-z]+-[0-9]+\.pooler\.supabase\.com$/.test(DB_POOLER_HOST ?? "") &&
    /^[1-9][0-9]{0,19}$/.test(DB_SYSTEM_ID ?? "") &&
    url.hostname === DB_POOLER_HOST && url.protocol === "postgresql:" &&
    url.port === "5432" && url.pathname === "/postgres" && !/[?#]/.test(env.RELEASE_DB_SESSION_URL) &&
    decodeURIComponent(url.username) === `${DB_ROLE}.${DB_REF}` && url.password);
  return {
    host: DB_POOLER_HOST, port: 5432, database: "postgres",
    user: `${DB_ROLE}.${DB_REF}`, password: decodeURIComponent(url.password),
    ssl: { rejectUnauthorized: true, servername: DB_POOLER_HOST, ca: env.DATABASE_CA_CERT || undefined },
    connectionTimeoutMillis: 10000, query_timeout: 20000,
  };
}

// Owner attestation from a protected environment, never from a dispatch input.
export function evidence(env, now = Date.now()) {
  const a = JSON.parse(env.RESTORE_RECEIPT);
  const backup = Date.parse(a.backupAt);
  const restored = Date.parse(a.restoredAt);
  requireSafe(typeof a.backupAt === 'string' && typeof a.restoredAt === 'string' &&
    /^[a-f0-9]{40}$/.test(a.sha) && a.sha === env.GITHUB_SHA &&
    a.source === env.DB_REF && a.system === env.DB_SYSTEM_ID &&
    a.destinationKind === "isolated-local-postgres" &&
    /^local:[a-f0-9]{32}$/.test(a.destination ?? "") &&
    [a.backupId, a.restoreId].every(s => typeof s === "string" && s.trim().length >= 4) &&
    a.verified === true && now - backup <= 86400000 && backup < restored && restored <= now);
}

function approvedMigrations() {
  const migrations = readMigrationFiles({ migrationsFolder: "packages/server/drizzle" });
  requireSafe(createHash("sha256").update(JSON.stringify(migrations)).digest("hex") === approved);
  return migrations;
}

export function privateGate(env) {
  const sha = env.REVIEWED_RELEASE_SHA;
  requireSafe(!env.CI && !env.GITHUB_ACTIONS && !env.VERCEL && /^[a-f0-9]{40}$/.test(sha ?? ""));
  const root = realpathSync(fileURLToPath(new URL("../..", import.meta.url)));
  requireSafe(realpathSync(process.cwd()) === root);
  const gitEnv = {
    PATH: env.PATH,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_OPTIONAL_LOCKS: "0",
  };
  const git = (...args) => execFileSync("git", ["-c", "core.fsmonitor=false", ...args], {
    cwd: root, env: gitEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
  requireSafe(realpathSync(git("rev-parse", "--show-toplevel").trim()) === root &&
    git("rev-parse", "HEAD").trim() === sha &&
    !git("ls-files", "-v", "-z").split("\0").some(entry => /^[a-zS] /.test(entry)) &&
    git("status", "--porcelain=v1", "--untracked-files=all", "-z") === "");
  evidence({ ...env, GITHUB_SHA: sha });
  approvedMigrations();
}

// One catalog/ledger snapshot for the read-only provider path and the write gate.
const schemaSQL = `
  WITH schema_check AS (

      SELECT to_regclass('public.agent_usage') IS NOT NULL AND
        to_regclass('public.agent_limits') IS NOT NULL AND
        to_regclass('public.agent_grants') IS NOT NULL AND
        to_regclass('public.agent_grants_expiry') IS NOT NULL AND
        EXISTS (
          SELECT 1 FROM pg_catalog.pg_index
          WHERE indexrelid = to_regclass('public.agent_refresh_generation')
            AND indrelid = to_regclass('public.agent_refresh_tokens')
            AND indisunique AND indisvalid AND indisready AND indpred IS NULL
            AND indnatts = 2 AND indnkeyatts = 2
            AND pg_get_indexdef(indexrelid, 1, true) = 'grant_id'
            AND pg_get_indexdef(indexrelid, 2, true) = 'generation'
        ) AND
        (SELECT count(*) FROM pg_catalog.pg_constraint WHERE convalidated AND
         (conrelid, conname) IN (
          ('public.agent_usage'::regclass, 'agent_usage_user_id_users_id_fk'),
          ('public.agent_actions'::regclass, 'agent_actions_grant_id_agent_grants_id_fk'),
          ('public.agent_actions'::regclass, 'agent_actions_pkey'),
          ('public.agent_refresh_tokens'::regclass, 'agent_refresh_tokens_grant_id_agent_grants_id_fk'),
          ('public.agent_refresh_tokens'::regclass, 'agent_refresh_tokens_pkey'),
          ('public.agent_grants'::regclass, 'agent_grants_session_id_sessions_id_fk'),
          ('public.agent_grants'::regclass, 'agent_grants_consent_hash_unique'),
          ('public.agent_grants'::regclass, 'agent_grants_code_hash_unique'),
          ('public.agent_grants'::regclass, 'agent_grants_token_hash_unique'))) = 9 AS ok
  ), columns AS (

      SELECT relname, string_agg(attname||':'||format_type(atttypid,atttypmod)||
        CASE WHEN attnotnull THEN '!' ELSE '' END, ',' ORDER BY attnum) AS signature
      FROM pg_catalog.pg_attribute JOIN pg_catalog.pg_class ON attrelid=pg_catalog.pg_class.oid
      WHERE relnamespace='public'::regnamespace AND relkind='r' AND relrowsecurity AND attnum>0 AND NOT attisdropped
        AND relname IN ('agent_grants','agent_limits','agent_usage','agent_refresh_tokens','agent_actions')
      GROUP BY relname
  ), exposed AS (

      SELECT 1 FROM pg_catalog.pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) acl
      WHERE c.relnamespace='public'::regnamespace
        AND c.relname IN ('agent_grants','agent_limits','agent_usage','agent_refresh_tokens','agent_actions') AND acl.grantee=0
      UNION ALL
      SELECT 1 FROM pg_catalog.pg_class c CROSS JOIN pg_catalog.pg_roles r
      WHERE c.relnamespace='public'::regnamespace
        AND c.relname IN ('agent_grants','agent_limits','agent_usage','agent_refresh_tokens','agent_actions')
        AND r.rolname IN ('anon','authenticated','service_role')
        AND (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
          OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))
      UNION ALL
      SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid
      CROSS JOIN LATERAL aclexplode(a.attacl) acl
      WHERE c.relnamespace='public'::regnamespace
        AND c.relname IN ('agent_grants','agent_usage','agent_limits','agent_refresh_tokens','agent_actions') AND acl.grantee=0
      LIMIT 1
  )
  SELECT schema_check.ok, (SELECT coalesce(json_agg(columns), '[]') FROM columns) AS columns,
    EXISTS (SELECT 1 FROM exposed) AS exposed
  FROM schema_check`;

function checkSchema({ ok, columns, exposed }) {
  requireSafe(ok === true && exposed === false);
  const signatures = Object.fromEntries(columns.map(r => [r.relname, r.signature]));
  requireSafe(signatures.agent_grants === "id:uuid!,session_id:uuid!,client_id:text!,redirect_uri:text!,resource:text!,scope:text[]!,challenge:text!,state:text!,consent_hash:text,code_hash:text,consumed:integer!,token_hash:text,expires_at:timestamp with time zone!" &&
    signatures.agent_limits === "bucket:integer!,minute:timestamp with time zone!,calls:integer!" &&
    signatures.agent_usage === "user_id:uuid!,minute:timestamp with time zone!,calls:integer!" &&
    signatures.agent_refresh_tokens === "token_hash:text!,grant_id:uuid!,generation:integer!,used:boolean!,expires_at:timestamp with time zone!" &&
    signatures.agent_actions === "id:uuid!,grant_id:uuid!,action:text!,args:jsonb!,expires_at:timestamp with time zone!,result:jsonb");
}

export const appliedSQL = `
  WITH secured AS (${schemaSQL}), ledger AS (
    SELECT id, hash, created_at::text AS created_at
    FROM drizzle.__drizzle_migrations ORDER BY id LIMIT 12
  )
  SELECT system_identifier::text AS system, current_database() AS database,
    current_user AS role,
    (SELECT json_agg(ledger ORDER BY id) FROM ledger) AS ledger, secured.*
  FROM pg_catalog.pg_control_system(), secured`;

export async function verifyApplied(env, request = fetch) {
  const migrations = approvedMigrations();
  requireSafe(/^[a-z0-9]{20}$/.test(env.DB_REF ?? "") &&
    /^[1-9][0-9]{0,19}$/.test(env.DB_SYSTEM_ID ?? "") && env.SUPABASE_READ_TOKEN);
  const response = await request(`https://api.supabase.com/v1/projects/${env.DB_REF}/database/query/read-only`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${env.SUPABASE_READ_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: appliedSQL, disable_statement_timeout: false }),
  });
  requireSafe(response.ok);
  const rows = await response.json();
  requireSafe(Array.isArray(rows) && rows.length === 1);
  const [row] = rows;
  requireSafe(row.system === env.DB_SYSTEM_ID && row.database === "postgres" &&
    row.role === "supabase_read_only_user" &&
    Array.isArray(row.ledger) && row.ledger.length === migrations.length &&
    row.ledger.every((entry, i) => entry.hash === migrations[i].hash &&
      entry.created_at === String(migrations[i].folderMillis)));
  checkSchema(row);
}

export async function expand(client, target, beforeWrite) {
  const migrations = approvedMigrations();
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'; SET LOCAL search_path=public, pg_temp");
    const { rows: [identity] } = await client.query(
      `SELECT system_identifier::text AS id, current_database() AS database,
        session_user AS login, current_user AS role, pg_try_advisory_xact_lock(210007) AS locked
      FROM pg_control_system()`);
    requireSafe(identity.locked && identity.id === target.system && identity.database === target.database &&
      identity.login === target.role && identity.role === target.role);
    await client.query("LOCK TABLE drizzle.__drizzle_migrations IN SHARE ROW EXCLUSIVE MODE");
    async function ledger() {
      const { rows } = await client.query(
        "SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id LIMIT 12");
      requireSafe([10, 11].includes(rows.length) && rows.every((r, i) =>
        r.hash === migrations[i].hash && String(r.created_at) === String(migrations[i].folderMillis)));
      return rows.length;
    }
    if (await ledger() === 10) {
      await beforeWrite();
      for (const m of migrations.slice(10)) {
        for (const sql of m.sql) await client.query(sql);
        await client.query("INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES ($1,$2)",
          [m.hash, m.folderMillis]);
      }

    }
    requireSafe(await ledger() === 11);
    checkSchema((await client.query(schemaSQL)).rows[0]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

function vercelProduction(env) {
  requireSafe(env.VERCEL === "1");
  if (env.VERCEL_ENV === "preview" && env.VERCEL_TARGET_ENV === "preview") return false;
  requireSafe(env.VERCEL_ENV === "production" && env.VERCEL_TARGET_ENV === "production" &&
    env.VERCEL_GIT_PROVIDER === "github" && env.VERCEL_GIT_REPO_OWNER === "maciejgos" &&
    env.VERCEL_GIT_REPO_SLUG === "minuform" && env.VERCEL_GIT_REPO_ID === "1476644946" && env.VERCEL_GIT_COMMIT_REF === "main" &&
    /^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA ?? ""));
  return true;
}

if (typeof import.meta.main !== "boolean") {
  throw new Error("Schema verification requires a Node version supporting import.meta.main (Node 24.2+).");
}

if (import.meta.main) {
  const env = process.env;
  try {
    // npm invokes the web workspace's Build Command from apps/web.
    const args = process.argv.slice(2);
    requireSafe(args.length === 1);
    if (args[0] === "--verify-applied") {
      process.chdir(fileURLToPath(new URL("../..", import.meta.url)));
      if (vercelProduction(env)) {
        await verifyApplied(env);
        console.log("Exact applied schema verified. Migration was a no-op.");
      } else {
        console.log("Preview build: production schema gate skipped.");
      }
    } else {
      requireSafe(args[0] === "--private");
      await migratePrivate(env);
    }
  } catch {
    console.error("Schema gate failed. Inspect build metadata, target, permissions and ledger before retrying.");
    process.exitCode = 1;
  }
}

async function migratePrivate(env) {
  privateGate(env);
  const client = new pg.Client(connection(env));
  client.on("error", () => { process.exitCode = 1; });
  await client.connect();
  try {
    await expand(client, { system: env.DB_SYSTEM_ID, database: "postgres", role: env.DB_ROLE }, () => privateGate(env));
  } finally { await client.end(); }
  console.log("Approved schema verified");
}
