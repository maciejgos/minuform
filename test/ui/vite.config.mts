import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({ root: new URL(".", import.meta.url).pathname, plugins: [react()], server: { host: "0.0.0.0", port: 3000, strictPort: true, fs: { allow: [new URL("../..", import.meta.url).pathname] } } });
