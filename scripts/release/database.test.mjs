import assert from "node:assert/strict";
import test from "node:test";
import { readMigrationFiles } from "drizzle-orm/migrator";
import pg from "pg";
import { expand } from "./migrate.mjs";

test("synthetic 0006 baseline, contested lock, atomic rollback, idempotence and drift", async () => {
  const url = new URL(process.env.DATABASE_URL_UNPOOLED);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.search, "");
  const name = "release_" + crypto.randomUUID().replaceAll("-", "");
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  url.pathname = "/" + name;
  const db = new pg.Client({ connectionString: url.href });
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
      for (const m of readMigrationFiles({migrationsFolder:"packages/server/drizzle"}).slice(0,7)) {
        for (const sql of m.sql) await db.query(sql);
        await db.query("INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES ($1,$2)",[m.hash,m.folderMillis]);
      }
      await db.query("INSERT INTO users(id) VALUES(gen_random_uuid())");
      let writes = 0;
      const approve = () => { writes++; };
      await assert.rejects(expand(db,{...target, system:"wrong"},approve));
      await assert.rejects(expand(db,{...target, database:"wrong"},approve));
      await assert.rejects(expand(db,{...target, role:"wrong"},approve));
      const other = new pg.Client({connectionString:url.href});
      await other.connect();
      try {
        await other.query("SELECT pg_advisory_lock(210007)");
        await assert.rejects(expand(db,target,approve));
      } finally { await other.end(); }
      assert.equal(writes,0);
      await assert.rejects(expand(db,target,() => { throw Error("no receipt"); }));
      await db.query("CREATE TABLE agent_limits(dummy integer)");
      await assert.rejects(expand(db,target,approve));
      assert.equal((await db.query("SELECT to_regclass('agent_usage') AS t")).rows[0].t,null);
      await db.query("DROP TABLE agent_limits");
      await db.query(`
        GRANT SELECT ON public.users TO anon;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT ON TABLES TO anon;
      `);
      await expand(db,target,approve);
      assert.equal((await db.query("SELECT has_table_privilege('anon','public.users','SELECT') AS allowed")).rows[0].allowed,true);
      assert.equal((await db.query("SELECT has_table_privilege('anon','public.agent_grants','SELECT') AS allowed")).rows[0].allowed,false);
      await expand(db,target,approve);
      assert.equal(writes,2);
      assert.equal((await db.query("SELECT * FROM users")).rowCount,1);
      await db.query("GRANT SELECT (client_id) ON agent_grants TO PUBLIC");
      await assert.rejects(expand(db,target,approve));
      await db.query("REVOKE SELECT (client_id) ON agent_grants FROM PUBLIC");
      await db.query("GRANT INSERT ON agent_usage TO anon");
      await assert.rejects(expand(db,target,approve));
      await db.query("REVOKE INSERT ON agent_usage FROM anon");
      await db.query("GRANT SELECT ON agent_grants TO " + parent);
      await assert.rejects(expand(db,target,approve));
      await db.query("REVOKE SELECT ON agent_grants FROM " + parent);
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
      if (createdParent) await admin.query("DROP ROLE " + parent);
      if (createdAnon) await admin.query("DROP ROLE anon");
    } finally { await admin.end(); }
  }
});
