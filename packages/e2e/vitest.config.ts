import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.e2e.test.ts"],
    globalSetup: ["setup/global-setup.ts"],
    fileParallelism: false,
    bail: 1,
    reporters: process.env.GITHUB_ACTIONS ? ["verbose", "github-actions"] : ["verbose"],
    testTimeout: 60_000,
    hookTimeout: 300_000,
  },
});
