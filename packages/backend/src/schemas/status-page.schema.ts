import z from "zod";

import { AlertKindSchema } from "./alert.schema";
import { ClusterIdSchema } from "./cluster.schema";

export const StatusPageSettingsSchema = z.object({
  enabled: z.boolean().meta({ description: "Whether the public status page is online" }),
  name: z.string().nullable().meta({
    description: "Name shown on the page, the bot's Discord name when null",
  }),
  description: z.string().nullable().meta({
    description: "Short text shown under the name",
  }),
});
export type StatusPageSettings = z.infer<typeof StatusPageSettingsSchema>;

export const UpdateStatusPageSchema = z.object({
  enabled: z.boolean().meta({
    description: "Whether the public status page is online",
  }),
  name: z.string().trim().max(64, "Keep the name under 64 characters").optional().meta({
    description: "Name shown on the page, leave empty to use the bot's Discord name",
  }),
  description: z
    .string()
    .trim()
    .max(200, "Keep the description under 200 characters")
    .optional()
    .meta({ description: "Short text shown under the name, leave empty for none" }),
});
export type UpdateStatusPage = z.infer<typeof UpdateStatusPageSchema>;

export const PublicClusterStateSchema = z
  .enum(["OPERATIONAL", "DEGRADED", "OUTAGE", "MAINTENANCE"])
  .meta({
    description:
      "OPERATIONAL: running, DEGRADED: starting or recovering, OUTAGE: down, MAINTENANCE: stopped on purpose",
  });
export type PublicClusterState = z.infer<typeof PublicClusterStateSchema>;

export const PublicStateSchema = z
  .enum(["OPERATIONAL", "DEGRADED", "PARTIAL_OUTAGE", "MAJOR_OUTAGE", "MAINTENANCE", "UNKNOWN"])
  .meta({ description: "Overall state of the bot, from its clusters. UNKNOWN: it has no cluster" });
export type PublicState = z.infer<typeof PublicStateSchema>;

export const PublicUptimeDaySchema = z.object({
  date: z.iso.date().meta({ description: "UTC day" }),
  uptime: z.number().min(0).max(1).nullable().meta({
    description: "Share of the shard time the bot was up, null without data",
  }),
  maintenance: z.boolean().meta({
    description: "Some clusters were stopped on purpose for part of the day",
  }),
});
export type PublicUptimeDay = z.infer<typeof PublicUptimeDaySchema>;

export const PublicClusterSchema = z.object({
  id: ClusterIdSchema,
  shardIds: z.array(z.number().int().nonnegative()).meta({ description: "Shards it runs" }),
  state: PublicClusterStateSchema,
  since: z.iso.datetime().nullable().meta({
    description: "Since when it is down or stopped, null while it runs",
  }),
});
export type PublicCluster = z.infer<typeof PublicClusterSchema>;

export const PublicIncidentKindSchema = AlertKindSchema.extract([
  "STOPPED",
  "CRASH_LOOP",
  "OOM_KILLED",
  "DEPLOY_FAILED",
]);
export type PublicIncidentKind = z.infer<typeof PublicIncidentKindSchema>;

export const PublicIncidentSchema = z.object({
  id: z.string().meta({ description: "Incident ID" }),
  kind: PublicIncidentKindSchema,
  shardIds: z.array(z.number().int().nonnegative()).meta({
    description: "Shards it hit, as they were laid out at the time",
  }),
  title: z.string().meta({ description: "What happened, in plain words" }),
  startedAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().nullable().meta({ description: "Null while it is ongoing" }),
});
export type PublicIncident = z.infer<typeof PublicIncidentSchema>;

export const DiscordComponentStateSchema = z
  .enum(["OPERATIONAL", "DEGRADED", "PARTIAL_OUTAGE", "MAJOR_OUTAGE", "MAINTENANCE"])
  .meta({ description: "State of a Discord service, from discordstatus.com" });
export type DiscordComponentState = z.infer<typeof DiscordComponentStateSchema>;

export const DiscordPlatformStatusSchema = z.object({
  components: z.array(
    z.object({
      name: z.enum(["Gateway", "API"]),
      state: DiscordComponentStateSchema,
    }),
  ),
  incidents: z.array(
    z.object({
      id: z.string(),
      name: z.string().meta({ description: "Title Discord gave the incident" }),
      impact: z.enum(["none", "minor", "major", "critical", "maintenance"]),
      url: z.url().meta({ description: "Page of the incident on discordstatus.com" }),
      startedAt: z.iso.datetime(),
    }),
  ),
});
export type DiscordPlatformStatus = z.infer<typeof DiscordPlatformStatusSchema>;

export const PublicStatusSchema = z.object({
  name: z.string().meta({ description: "Name of the bot" }),
  description: z.string().nullable(),
  avatarUrl: z.string().nullable().meta({ description: "Avatar of the bot on the Discord CDN" }),
  state: PublicStateSchema,
  totalShards: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime().meta({ description: "When this status was computed" }),
  uptime: z.number().min(0).max(1).nullable().meta({
    description: "Uptime of the bot over the days of the history, null without data",
  }),
  days: z.array(PublicUptimeDaySchema).meta({ description: "From the oldest to today" }),
  clusters: z.array(PublicClusterSchema),
  incidents: z.array(PublicIncidentSchema).meta({
    description: "Incidents of the history, the most recent first",
  }),
  discord: DiscordPlatformStatusSchema.nullable().meta({
    description: "Gateway and API state from discordstatus.com, null when it cannot be reached",
  }),
});
export type PublicStatus = z.infer<typeof PublicStatusSchema>;
