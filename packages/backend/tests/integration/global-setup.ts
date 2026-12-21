import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

const PROXY_CONTEXT = fileURLToPath(new URL("../../../proxy", import.meta.url));

function build(tag: string, target?: string) {
  execFileSync(
    "docker",
    ["build", "--quiet", "--tag", tag, ...(target ? ["--target", target] : []), PROXY_CONTEXT],
    { stdio: "ignore" },
  );
}

export default async function setup(project: TestProject) {
  build("hallmaster-proxy:integration");
  build("hallmaster-discord-mock:integration", "discord-mock");

  const database = await new PostgreSqlContainer("postgres:17-alpine").start();
  const databaseUrl = database.getConnectionUri();

  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: "ignore",
  });

  project.provide("databaseUrl", databaseUrl);

  return async () => {
    await database.stop();
  };
}
