import assert from "node:assert/strict";
import test from "node:test";
import pg from "pg";
import { connectDatabase } from "../src/database.ts";

const databaseUrl = "postgresql://localhost/minuform";

test("the configured database CA retains certificate verification with a URL SSL mode", async () => {
  const { db, close } = connectDatabase(databaseUrl + "?sslmode=require", "fixture CA");
  try {
    const client = new pg.Client(db.$client.options);
    assert.deepEqual(client.ssl, { ca: "fixture CA", rejectUnauthorized: true });
  } finally {
    await close();
  }
});

test("URL TLS overrides cannot replace the configured database CA", () => {
  for (const option of ["ssl=true", "ssl=0", "sslnegotiation=direct", "sslcert=file", "sslkey=file", "sslrootcert=file"]) {
    assert.throws(() => connectDatabase(databaseUrl + "?" + option, "fixture CA"), /URL TLS overrides/);
  }
});
