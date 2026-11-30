import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

export function connectDatabase(connectionString: string) {
  const pool = new pg.Pool({ connectionString, max: 5 });
  return { db: drizzle(pool), close: () => pool.end() };
}

export type Database = ReturnType<typeof connectDatabase>["db"];
