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
  try {
    await admin.query("CREATE DATABASE " + name);
    try {
      await db.connect();
      const {rows:[{id}]} = await db.query("SELECT system_identifier::text AS id FROM pg_control_system()");
      await db.query("CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations(id serial primary key, hash text not null, created_at bigint)");
      for (const m of readMigrationFiles({migrationsFolder:"packages/server/drizzle"}).slice(0,7)) {
        for (const sql of m.sql) await db.query(sql);
        await db.query("INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES ($1,$2)",[m.hash,m.folderMillis]);
      }
      await db.query("INSERT INTO users(id) VALUES(gen_random_uuid())");
      let writes = 0;
      const approve = () => { writes++; };
      await assert.rejects(expand(db,"wrong",approve));
      const other = new pg.Client({connectionString:url.href});
      await other.connect();
      try {
        await other.query("SELECT pg_advisory_lock(210007)");
        await assert.rejects(expand(db,id,approve));
      } finally { await other.end(); }
      assert.equal(writes,0);
      await assert.rejects(expand(db,id,() => { throw Error("no receipt"); }));
      await db.query("CREATE TABLE agent_limits(dummy integer)");
      await assert.rejects(expand(db,id,approve));
      assert.equal((await db.query("SELECT to_regclass('agent_usage') AS t")).rows[0].t,null);
      await db.query("DROP TABLE agent_limits");
      await expand(db,id,approve);
      await expand(db,id,approve);
      assert.equal(writes,2);
      assert.equal((await db.query("SELECT * FROM users")).rowCount,1);
      await db.query("GRANT SELECT ON agent_grants TO PUBLIC");
      await assert.rejects(expand(db,id,approve));
      await db.query("REVOKE SELECT ON agent_grants FROM PUBLIC");
      await db.query("ALTER TABLE agent_limits RENAME COLUMN calls TO unexpected");
      await assert.rejects(expand(db,id,approve));
      await db.query("ALTER TABLE agent_limits RENAME COLUMN unexpected TO calls");
      await db.query("UPDATE drizzle.__drizzle_migrations SET hash='drift' WHERE id=1");
      await assert.rejects(expand(db,id,approve));
    } finally {
      await db.end();
      await admin.query("DROP DATABASE " + name);
    }
  } finally { await admin.end(); }
});
