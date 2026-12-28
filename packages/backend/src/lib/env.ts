import "dotenv/config";
import z from "zod";

const EnvironmentSchema = z.object({
  SECRET: z.string().min(32, "Generate it with: openssl rand -base64 32"),
  OWNER_DISCORD_ID: z
    .string()
    .regex(/^(\d{17,20})?$/, "Use the Discord ID of your account")
    .default(""),
  PORT: z.coerce.number().int().positive().default(3000),
  ORIGIN: z.url({ protocol: /^https?$/ }).optional(),
  DISCORD_CLIENT_ID: z.string(),
  DISCORD_CLIENT_SECRET: z.string(),
  DISCORD_URL: z.url().default("https://discord.com"),
  METRICS_INTERVAL_SECONDS: z.coerce.number().int().positive().default(15),
  METRICS_RETENTION_DAYS: z.coerce.number().int().positive().default(7),
  CLUSTER_READY_DELAY_SECONDS: z.coerce.number().int().nonnegative().default(10),
  CLUSTER_READY_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(300),
  STATUS_PAGE_CACHE_SECONDS: z.coerce.number().int().positive().default(30),
  PROXY_IMAGE: z.string().min(1).default("ghcr.io/hallmasterorg/hallmaster-discord-proxy:latest"),
  PROXY_UPSTREAM_URL: z.url().optional(),
  PROXY_STATS_INTERVAL_SECONDS: z.coerce.number().int().positive().default(5),
  APP_VERSION: z
    .string()
    .default("")
    .transform((version) => version.replace(/^v/, "") || null),
  UPDATE_CHECK: z.stringbool().default(true),
});

const env = EnvironmentSchema.parse(process.env);
export default env;
