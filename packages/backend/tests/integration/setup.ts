import { inject } from "vitest";

process.env.DATABASE_URL = inject("databaseUrl");
process.env.SECRET = "integration-secret-integration-secret";
process.env.OWNER_DISCORD_ID = "111111111111111111";
process.env.DISCORD_CLIENT_ID = "integration-client";
process.env.DISCORD_CLIENT_SECRET = "integration-secret";
process.env.CLUSTER_READY_DELAY_SECONDS = "0";
process.env.PROXY_IMAGE = "hallmaster-proxy:integration";
process.env.PROXY_UPSTREAM_URL = "http://hallmaster-discord-mock-integration:3000";
