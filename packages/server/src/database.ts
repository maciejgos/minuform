import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

export function connectDatabase(connectionString: string, certificateAuthority?: string) {
  const config: pg.PoolConfig = { connectionString, max: 5 };
  if (certificateAuthority !== undefined) {
    const url = new URL(connectionString);
    if (["sslcert", "sslkey", "sslrootcert"].some(key => url.searchParams.has(key))) {
      throw new Error("Supply PostgreSQL TLS certificates through one configuration source");
    }
    // node-postgres replaces the explicit TLS options if the URL contains sslmode.
    url.searchParams.delete("sslmode");
    config.connectionString = url.href;
    config.ssl = { ca: certificateAuthority, rejectUnauthorized: true };
  }
  const pool = new pg.Pool(config);
  return { db: drizzle(pool), close: () => pool.end() };
}

export type Database = ReturnType<typeof connectDatabase>["db"];
