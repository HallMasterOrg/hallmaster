import z from "zod";

export const PROXY_GLOBAL_LIMIT_MAX = 100_000;

export const ProxySettingsSchema = z.object({
  enabled: z.boolean().meta({
    description: "Whether the clusters send their Discord API requests through the proxy",
  }),
  globalLimit: z
    .number({ error: "Enter a number of requests per second" })
    .int("Enter a whole number")
    .min(1, "Allow at least 1 request per second")
    .max(PROXY_GLOBAL_LIMIT_MAX, `Allow at most ${PROXY_GLOBAL_LIMIT_MAX} requests per second`)
    .meta({
      description:
        "Requests per second the bot token may send, shared by every cluster (50 unless Discord raised it)",
    }),
});
export type ProxySettings = z.infer<typeof ProxySettingsSchema>;

export const ProxyStateSchema = z
  .enum(["RUNNING", "STARTING", "UNHEALTHY", "STOPPED", "MISSING"])
  .meta({
    description: "State of the proxy container, MISSING when HallMaster does not run it",
  });
export type ProxyState = z.infer<typeof ProxyStateSchema>;

export const ProxySchema = ProxySettingsSchema.extend({
  state: ProxyStateSchema,
  image: z.string().meta({ description: "Image the proxy runs from" }),
  startedAt: z.iso.datetime().nullable().meta({
    description: "When the running proxy container started, null when none runs",
  }),
  apiUrl: z.string().meta({
    description: "Base URL of the Discord API given to the clusters when the proxy is on",
  }),
  variable: z.string().meta({
    description: "Environment variable holding that URL in the clusters",
  }),
  error: z.string().nullable().meta({
    description: "Why HallMaster could not run or reach the proxy, null when all is well",
  }),
  clusters: z.object({
    total: z.number().int().meta({ description: "Clusters of the bot" }),
    proxied: z.number().int().meta({ description: "Clusters deployed to go through the proxy" }),
  }),
});
export type Proxy = z.infer<typeof ProxySchema>;

const HistogramSchema = z.object({
  boundsMs: z.array(z.number()),
  counts: z.array(z.number()),
  sumMs: z.number(),
});

export const ProxyInvalidLevelSchema = z.enum(["normal", "warning", "slowdown", "stopped"]).meta({
  description:
    "normal below half of the Cloudflare limit, then warning, slowdown from 75% (failing routes wait) and stopped from 95% (the proxy answers instead of Discord)",
});

const ProxyRouteSchema = z.object({
  route: z.string().meta({ description: "Method and path, with the IDs replaced" }),
  requests: z.number().int(),
  rateLimited: z.number().int(),
  invalid: z.number().int(),
  errors: z
    .number()
    .int()
    .meta({ description: "5xx answers and requests that never reached Discord" }),
  blocked: z.number().int().default(0).meta({
    description: "Requests the proxy answered itself to protect the token or the IP",
  }),
  avgWaitedMs: z.number(),
});

const ProxyBucketSchema = z.object({
  route: z.string(),
  major: z.string().meta({ description: "Channel, guild or webhook ID the bucket belongs to" }),
  waiters: z.number().int().meta({ description: "Requests waiting for this bucket" }),
  limit: z.number().int(),
  resetInMs: z.number(),
});

export const ProxySnapshotSchema = z.object({
  version: z.string(),
  startedAt: z.iso.datetime({ offset: true }),
  uptimeSeconds: z.number(),
  globalLimit: z.number().int(),
  maxWaitMs: z.number(),
  requests: z.number().int(),
  inFlight: z.number().int(),
  waiting: z.number().int(),
  statuses: z.record(z.string(), z.number().int()),
  upstreamErrors: z.number().int(),
  rateLimited: z.object({
    user: z.number().int(),
    global: z.number().int(),
    shared: z.number().int(),
    local: z.number().int(),
  }),
  rejected: z.number().int(),
  invalid: z.object({
    window: z.number().int(),
    limit: z.number().int(),
    windowSeconds: z.number().int(),
    level: ProxyInvalidLevelSchema,
    total: z.number().int(),
  }),
  queue: HistogramSchema,
  upstream: HistogramSchema,
  buckets: z.object({ tracked: z.number().int(), saturated: z.array(ProxyBucketSchema) }),
  routes: z.array(ProxyRouteSchema),
});
export type ProxySnapshot = z.infer<typeof ProxySnapshotSchema>;

export const ProxyStatsPointSchema = z.object({
  at: z.iso.datetime(),
  requestsPerSecond: z.number(),
  discordRateLimited: z.number().int().meta({ description: "429 returned by Discord" }),
  proxyRateLimited: z.number().int().meta({
    description: "429 returned by the proxy because the wait would have been too long",
  }),
  rejected: z.number().int().meta({
    description: "Requests the proxy answered itself to protect the token or the IP",
  }),
  errors: z
    .number()
    .int()
    .meta({ description: "5xx answers and requests that never reached Discord" }),
  queueP50Ms: z.number().nullable(),
  queueP99Ms: z.number().nullable(),
  upstreamP50Ms: z.number().nullable(),
  upstreamP99Ms: z.number().nullable(),
  invalidRequests: z
    .number()
    .int()
    .meta({ description: "Invalid requests in the last 10 minutes" }),
  waiting: z.number().int(),
});
export type ProxyStatsPoint = z.infer<typeof ProxyStatsPointSchema>;

export const ProxyStatsSchema = z.object({
  current: z
    .object({
      version: z.string(),
      uptimeSeconds: z.number(),
      globalLimit: z.number().int(),
      maxWaitMs: z.number(),
      requests: z.number().int(),
      inFlight: z.number().int(),
      waiting: z.number().int(),
      statuses: z.record(z.string(), z.number().int()),
      upstreamErrors: z.number().int(),
      rateLimited: ProxySnapshotSchema.shape.rateLimited,
      rejected: z.number().int(),
      invalid: ProxySnapshotSchema.shape.invalid,
      queueP50Ms: z.number().nullable(),
      queueP99Ms: z.number().nullable(),
      upstreamP50Ms: z.number().nullable(),
      upstreamP99Ms: z.number().nullable(),
      buckets: ProxySnapshotSchema.shape.buckets,
      routes: z.array(ProxyRouteSchema),
    })
    .nullable()
    .meta({ description: "Latest figures read from the proxy, null when it could not be reached" }),
  intervalSeconds: z.number().int().meta({ description: "Seconds between two points" }),
  series: z.array(ProxyStatsPointSchema).meta({ description: "Last hour, oldest first" }),
});
export type ProxyStats = z.infer<typeof ProxyStatsSchema>;
