import assert from "node:assert/strict";
import test from "node:test";
import { readMigrationFiles } from "drizzle-orm/migrator";
import pg from "pg";
import { appliedSQL, expand, verifyApplied } from "./migrate.mjs";

test("synthetic 0008 baseline, contested lock, atomic rollback, idempotence and drift", async () => {
  const url = new URL(process.env.DATABASE_URL_UNPOOLED);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.search, "");
  const name = "release_" + crypto.randomUUID().replaceAll("-", "");
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  url.pathname = "/" + name;
  const db = new pg.Client({ connectionString: url.href });
  let createdReader = false;
  let createdAnon = false;
  let createdParent = false;
  const parent = name + "_parent";
  try {
    const { rowCount } = await admin.query("SELECT 1 FROM pg_roles WHERE rolname='anon'");
    if (!rowCount) {
      await admin.query("CREATE ROLE anon");
      createdAnon = true;
    }
    await admin.query("CREATE ROLE " + parent);
    createdParent = true;
    await admin.query(`GRANT ${parent} TO anon WITH INHERIT TRUE`);
    await admin.query("CREATE DATABASE " + name);
    try {
      await db.connect();
      const {rows:[{id}]} = await db.query("SELECT system_identifier::text AS id FROM pg_control_system()");
      const target = { system: id, database: name, role: decodeURIComponent(url.username) };
      await db.query("CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations(id serial primary key, hash text not null, created_at bigint)");
      for (const m of readMigrationFiles({migrationsFolder:"packages/server/drizzle"}).slice(0,9)) {
        for (const sql of m.sql) await db.query(sql);
        await db.query("INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES ($1,$2)",[m.hash,m.folderMillis]);
      }
      await db.query("ALTER TABLE agent_usage ENABLE ROW LEVEL SECURITY; ALTER TABLE agent_limits ENABLE ROW LEVEL SECURITY; ALTER TABLE agent_grants ENABLE ROW LEVEL SECURITY");
      await db.query("INSERT INTO users(id) VALUES(gen_random_uuid())");
      let writes = 0;
      const approve = () => { writes++; };
      await assert.rejects(expand(db,{...target, system:"wrong"},approve));
      await assert.rejects(expand(db,{...target, database:"wrong"},approve));
      await assert.rejects(expand(db,{...target, role:"wrong"},approve));
      // The Management API is mocked at its HTTP boundary. Evaluate its exact
      // fixed query with the provider's restricted role in a read-only transaction.
      if (!(await db.query("SELECT 1 FROM pg_roles WHERE rolname='supabase_read_only_user'")).rowCount) {
        await db.query("CREATE ROLE supabase_read_only_user");
        createdReader = true;
      }
      await db.query(`
        GRANT USAGE ON SCHEMA drizzle TO supabase_read_only_user;
        GRANT SELECT ON drizzle.__drizzle_migrations TO supabase_read_only_user;
        GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO supabase_read_only_user;
      `);
      const schemaEnv = { DB_SYSTEM_ID: id, DB_REF: "b".repeat(20), SUPABASE_READ_TOKEN: "fixture" };
      const verify = (patch = {}, transform = row => row) => verifyApplied({ ...schemaEnv, ...patch }, async (endpoint, request) => {
        assert.equal(endpoint, `https://api.supabase.com/v1/projects/${schemaEnv.DB_REF}/database/query/read-only`);
        assert.equal(request.method, "POST");
        const { query } = JSON.parse(request.body);
        assert.equal(query, appliedSQL);
        await db.query("BEGIN READ ONLY; SET LOCAL ROLE supabase_read_only_user");
        try {
          const { rows } = await db.query(query);
          return Response.json(rows.map(row => transform({ ...row, database: row.database === name ? "postgres" : row.database })));
        } finally { await db.query("ROLLBACK"); }
      });
      await assert.rejects(verify());
      const other = new pg.Client({connectionString:url.href});
      await other.connect();
      try {
        await other.query("SELECT pg_advisory_lock(210007)");
        await assert.rejects(expand(db,target,approve));
      } finally { await other.end(); }
      assert.equal(writes,0);
      await assert.rejects(expand(db,target,() => { throw Error("no receipt"); }));
      await db.query("CREATE INDEX agent_refresh_generation ON users (id)");
      await assert.rejects(expand(db,target,approve));
      assert.equal((await db.query('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations')).rows[0].n,9);
      assert.equal((await db.query("SELECT to_regclass('public.agent_refresh_tokens') AS t")).rows[0].t, null);
      await db.query("DROP INDEX agent_refresh_generation");
      await db.query(`
        GRANT SELECT ON public.users TO anon;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT ON TABLES TO anon;
      `);
      await expand(db,target,approve);
      assert.equal((await db.query("SELECT has_table_privilege('anon','public.users','SELECT') AS allowed")).rows[0].allowed,true);
      assert.equal((await db.query("SELECT has_table_privilege('anon','public.agent_refresh_tokens','SELECT') AS allowed")).rows[0].allowed,false);
      await expand(db,target,approve);
      assert.equal(writes,2);
      await verify();
      await verify();
      await assert.rejects(verify({ DB_SYSTEM_ID: "123" }));
      await assert.rejects(verify({}, row => ({ ...row, role: "postgres" })));
      await assert.rejects(verify({}, row => ({ ...row, ledger: row.ledger.slice(0, 9) })));
      await assert.rejects(verify({}, row => ({ ...row, ledger: row.ledger.map((entry, i) => i === 8 ? { ...entry, hash: "wrong" } : entry) })));
      assert.equal((await db.query("SELECT * FROM users")).rowCount,1);
      await db.query("GRANT SELECT (client_id) ON agent_grants TO PUBLIC");
      await assert.rejects(expand(db,target,approve));
      await db.query("REVOKE SELECT (client_id) ON agent_grants FROM PUBLIC");
      await db.query("GRANT INSERT ON agent_usage TO anon");
      await assert.rejects(verify());
      await assert.rejects(expand(db,target,approve));
      await db.query("REVOKE INSERT ON agent_usage FROM anon");
      await db.query("GRANT SELECT ON agent_grants TO " + parent);
      await assert.rejects(expand(db,target,approve));
      await db.query("REVOKE SELECT ON agent_grants FROM " + parent);
      await db.query("DROP INDEX agent_refresh_generation; CREATE INDEX agent_refresh_generation ON agent_refresh_tokens (grant_id, generation)");
      await assert.rejects(verify());
      await db.query("DROP INDEX agent_refresh_generation; CREATE UNIQUE INDEX agent_refresh_generation ON agent_refresh_tokens (grant_id, generation)");
      await db.query("ALTER TABLE agent_limits RENAME COLUMN calls TO unexpected");
      await assert.rejects(expand(db,target,approve));
      await db.query("ALTER TABLE agent_limits RENAME COLUMN unexpected TO calls");
      await db.query("UPDATE drizzle.__drizzle_migrations SET hash='drift' WHERE id=1");
      await assert.rejects(expand(db,target,approve));
    } finally {
      await db.end();
      await admin.query("DROP DATABASE " + name);
    }
  } finally {
    try {
      if (createdReader) await admin.query("DROP ROLE supabase_read_only_user");
      if (createdParent) await admin.query("DROP ROLE " + parent);
      if (createdAnon) await admin.query("DROP ROLE anon");
    } finally { await admin.end(); }
  }
});
