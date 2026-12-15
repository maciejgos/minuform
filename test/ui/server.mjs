import { createServer } from "vite";
const server = await createServer({ configFile: new URL("./vite.config.mts", import.meta.url).pathname });
await server.listen();
process.once("SIGTERM", async () => { await server.close(); process.exit(0); });
