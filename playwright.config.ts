import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./test/ui", fullyParallel: true,
  use: {
    baseURL: "http://127.0.0.1:3000",
    timezoneId: "UTC",
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE },
  },
  webServer: { command: "node test/ui/server.mjs", url: "http://127.0.0.1:3000", reuseExistingServer: !process.env.CI },
});
