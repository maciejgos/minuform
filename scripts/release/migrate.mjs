import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { readMigrationFiles } from "drizzle-orm/migrator";
import pg from "pg";

const approved = "8ea7a431f1ca8647d32d07cdd8d420cbfc1e927426e75b9aa863411251178816";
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
      // Supabase default ACLs can grant API roles access on creation. Keep
      // these three tables private before their DDL becomes visible.
      await client.query(`
        REVOKE ALL ON public.agent_usage, public.agent_grants, public.agent_limits FROM PUBLIC;
        DO $$
        DECLARE api_role name;
        BEGIN
          FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')
          LOOP
            EXECUTE format('REVOKE ALL ON public.agent_usage, public.agent_grants, public.agent_limits FROM %I', api_role);
          END LOOP;
        END $$;
        ALTER TABLE public.agent_usage ENABLE ROW LEVEL SECURITY;
        ALTER TABLE public.agent_grants ENABLE ROW LEVEL SECURITY;
        ALTER TABLE public.agent_limits ENABLE ROW LEVEL SECURITY;
      `);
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
    const { rows: columns } = await client.query(`
      SELECT relname, string_agg(attname||':'||format_type(atttypid,atttypmod)||
        CASE WHEN attnotnull THEN '!' ELSE '' END, ',' ORDER BY attnum) AS signature
      FROM pg_attribute JOIN pg_class ON attrelid=pg_class.oid
      WHERE relnamespace='public'::regnamespace AND relkind='r' AND relrowsecurity AND attnum>0 AND NOT attisdropped
        AND relname IN ('agent_grants','agent_limits','agent_usage')
      GROUP BY relname`);
    const signatures = Object.fromEntries(columns.map(r => [r.relname, r.signature]));
    requireSafe(signatures.agent_grants === "id:uuid!,session_id:uuid!,client_id:text!,redirect_uri:text!,resource:text!,scope:text[]!,challenge:text!,state:text!,consent_hash:text,code_hash:text,consumed:integer!,token_hash:text,expires_at:timestamp with time zone!" &&
      signatures.agent_limits === "bucket:integer!,minute:timestamp with time zone!,calls:integer!" &&
      signatures.agent_usage === "user_id:uuid!,minute:timestamp with time zone!,calls:integer!");
    // Reject drift, including inherited privileges and PUBLIC column grants.
    const exposed = await client.query(`
      SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) acl
      WHERE c.relnamespace='public'::regnamespace
        AND c.relname IN ('agent_grants','agent_limits','agent_usage') AND acl.grantee=0
      UNION ALL
      SELECT 1 FROM pg_class c CROSS JOIN pg_roles r
      WHERE c.relnamespace='public'::regnamespace
        AND c.relname IN ('agent_grants','agent_limits','agent_usage')
        AND r.rolname IN ('anon','authenticated','service_role')
        AND (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
          OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))
      UNION ALL
      SELECT 1 FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
      CROSS JOIN LATERAL aclexplode(a.attacl) acl
      WHERE c.relnamespace='public'::regnamespace
        AND c.relname IN ('agent_grants','agent_usage','agent_limits') AND acl.grantee=0
      LIMIT 1`);
    requireSafe(exposed.rowCount === 0);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

if (import.meta.main) {
  const env = process.env;
  try {
    const args = process.argv.slice(2);
    requireSafe(args.length === 0 || (args.length === 1 && args[0] === "--private"));
    const privateMode = args.length === 1;
    const preflight = privateMode
      ? () => privateGate(env)
      : (await import("./release.mjs")).current;
    await preflight();
    const client = new pg.Client(connection(env));
    client.on("error", () => { process.exitCode = 1; });
    await client.connect();
    try {
      await expand(client, { system: env.DB_SYSTEM_ID, database: "postgres", role: env.DB_ROLE }, async () => {
        if (!privateMode) evidence(env);
        await preflight();
      });
    } finally { await client.end(); }
    console.log("Approved schema verified");
  } catch {
    console.error("Schema gate failed. Inspect target, restore evidence and ledger before retry.");
    process.exitCode = 1;
  }
}
