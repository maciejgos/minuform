import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { connectDatabase } from "./database.ts";

const connectionString = process.env.DATABASE_URL_UNPOOLED;
if (!connectionString) throw new Error("Set DATABASE_URL_UNPOOLED to the direct PostgreSQL URL");
const { db, close } = connectDatabase(connectionString, process.env.DATABASE_CA_CERT);
try {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
} finally {
  await close();
}
