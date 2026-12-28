import z from "zod";

import { ClusterIdSchema } from "./cluster.schema";
import { MemberRoleSchema, UserIdSchema, UserRoleSchema } from "./user.schema";

export const ActivityGroupSchema = z
  .enum(["clusters", "deploys", "settings", "team", "sign-ins"])
  .meta({ description: "Family of actions" });
export type ActivityGroup = z.infer<typeof ActivityGroupSchema>;

const NoDetailsSchema = z.object({});

const ClusterIdsSchema = z.array(ClusterIdSchema);

const BulkDetailsSchema = z.object({
  clusters: ClusterIdsSchema.meta({ description: "Clusters the action applied to" }),
  failed: ClusterIdsSchema.default([]).meta({ description: "Clusters the action failed on" }),
});

const ImageDetailsSchema = z.object({
  image: z.string().meta({ description: "Image reference with its tag, never the credentials" }),
});

const NamesSchema = z.array(z.string());

export const ACTIVITIES = {
  "cluster.start": { group: "clusters", details: NoDetailsSchema },
  "cluster.stop": { group: "clusters", details: NoDetailsSchema },
  "cluster.restart": { group: "clusters", details: NoDetailsSchema },
  "cluster.auto-restart": { group: "clusters", details: NoDetailsSchema },
  "cluster.remove": { group: "clusters", details: NoDetailsSchema },
  "clusters.start": { group: "clusters", details: BulkDetailsSchema },
  "clusters.stop": { group: "clusters", details: BulkDetailsSchema },
  "clusters.restart": { group: "clusters", details: BulkDetailsSchema },
  "clusters.layout": {
    group: "clusters",
    details: z.object({ clusters: z.number().int(), shards: z.number().int() }),
  },
  "clusters.redeploy": { group: "deploys", details: NoDetailsSchema },
  "ci.deploy": { group: "deploys", details: ImageDetailsSchema },
  "clusters.rollback": {
    group: "deploys",
    details: ImageDetailsSchema.extend({
      cluster: ClusterIdSchema.meta({ description: "Cluster that could not run the image" }),
    }),
  },
  "clusters.recover": {
    group: "deploys",
    details: z.object({
      clusters: ClusterIdsSchema.meta({ description: "Clusters put back on the previous version" }),
    }),
  },
  "deployments.rollback": { group: "deploys", details: ImageDetailsSchema },
  "deployments.auto-rollback": { group: "deploys", details: ImageDetailsSchema },
  "deployments.settings": {
    group: "deploys",
    details: z.object({ autoRollback: z.boolean() }),
  },
  "bot.register": { group: "settings", details: NoDetailsSchema },
  "bot.token": { group: "settings", details: NoDetailsSchema },
  "bot.remove": { group: "settings", details: NoDetailsSchema },
  "bot.image": { group: "settings", details: ImageDetailsSchema },
  "bot.environment": {
    group: "settings",
    details: z.object({ added: NamesSchema, changed: NamesSchema, removed: NamesSchema }),
  },
  "bot.resources": {
    group: "settings",
    details: z.object({
      memoryLimitMb: z.number().int().nullable(),
      cpuLimit: z.number().nullable(),
      failed: ClusterIdsSchema.meta({ description: "Clusters Docker refused the limits on" }),
    }),
  },
  "bot.networks": {
    group: "settings",
    details: z.object({
      networks: NamesSchema.meta({ description: "Docker networks the clusters now join" }),
    }),
  },
  "bot.healthcheck": {
    group: "settings",
    details: z.object({
      commandChanged: z
        .boolean()
        .meta({ description: "Whether the command changed, never its text" }),
    }),
  },
  "bot.restarts": { group: "settings", details: z.object({ autoRestart: z.boolean() }) },
  "webhook.token": { group: "settings", details: NoDetailsSchema },
  "alerts.webhook.update": { group: "settings", details: NoDetailsSchema },
  "alerts.webhook.remove": { group: "settings", details: NoDetailsSchema },
  "alerts.webhook.test": { group: "settings", details: NoDetailsSchema },
  "status-page.update": { group: "settings", details: z.object({ enabled: z.boolean() }) },
  "proxy.update": {
    group: "settings",
    details: z.object({ enabled: z.boolean(), globalLimit: z.number().int() }),
  },
  "proxy.upgrade": { group: "settings", details: ImageDetailsSchema },
  "user.add": {
    group: "team",
    details: z.object({ role: MemberRoleSchema.default("ADMIN") }),
  },
  "user.role": {
    group: "team",
    details: z.object({ from: UserRoleSchema, to: UserRoleSchema }),
  },
  "user.remove": { group: "team", details: NoDetailsSchema },
  "user.ownership": { group: "team", details: NoDetailsSchema },
  "user.team-sync": {
    group: "team",
    details: z.object({
      added: NamesSchema.meta({ description: "Every member added" }),
      viewers: NamesSchema.default([]).meta({ description: "Members added as viewers" }),
    }),
  },
  "auth.login": { group: "sign-ins", details: NoDetailsSchema },
} as const satisfies Record<string, { group: ActivityGroup; details: z.ZodObject }>;

export type ActivityAction = keyof typeof ACTIVITIES;
export type ActivityDetails<A extends ActivityAction = ActivityAction> = z.infer<
  (typeof ACTIVITIES)[A]["details"]
>;

export const ActivityActionSchema = z
  .enum(Object.keys(ACTIVITIES) as [ActivityAction, ...ActivityAction[]])
  .meta({ description: "What was done" });

export const ActivityActorKindSchema = z.enum(["USER", "CI", "SYSTEM"]).meta({
  description:
    "USER: a member of the dashboard, CI: the deploy webhook, SYSTEM: HallMaster on its own",
});
export type ActivityActorKind = z.infer<typeof ActivityActorKindSchema>;

export const ActivityActorSchema = z.object({
  kind: ActivityActorKindSchema,
  id: UserIdSchema.nullable().meta({ description: "Discord ID of the member, null otherwise" }),
  name: z.string().meta({ description: "Name of the actor when the action was done" }),
  avatarUrl: z.string().nullable().meta({ description: "Avatar of the member at that time" }),
});
export type ActivityActor = z.infer<typeof ActivityActorSchema>;
export const ActivityActorsSchema = z.array(ActivityActorSchema).meta({
  description: "Everyone found in the activity log, the most recently active first",
});

export const ActivityTargetSchema = z.object({
  id: z.string().meta({ description: "ID of the cluster or member the action applied to" }),
  name: z.string().nullable().meta({ description: "Name of the member at that time" }),
});
export type ActivityTarget = z.infer<typeof ActivityTargetSchema>;

export const ActivityEntrySchema = z.object({
  id: z.uuid().meta({ description: "Entry ID" }),
  at: z.iso.datetime().meta({ description: "When the action succeeded" }),
  actor: ActivityActorSchema,
  action: ActivityActionSchema,
  group: ActivityGroupSchema,
  target: ActivityTargetSchema.nullable(),
  details: z.record(z.string(), z.unknown()).meta({
    description: "A few facts about the action, never a secret or a variable value",
  }),
  summary: z.string().meta({
    description: "What the actor did, as a sentence to put after their name",
  }),
});
export type ActivityEntry = z.infer<typeof ActivityEntrySchema>;

export const ActivityPageSchema = z.object({
  entries: z.array(ActivityEntrySchema).meta({ description: "Entries, the newest first" }),
  nextCursor: z.uuid().nullable().meta({
    description: "Cursor of the next page, null on the last one",
  }),
});
export type ActivityPage = z.infer<typeof ActivityPageSchema>;

export const ActivityQuerySchema = z.object({
  actor: z
    .union([UserIdSchema, z.literal("CI"), z.literal("SYSTEM")])
    .optional()
    .meta({ description: "Only the entries of this member, of the CI or of HallMaster" }),
  group: ActivityGroupSchema.optional().meta({ description: "Only this family of actions" }),
  cursor: z.uuid().optional().meta({ description: "nextCursor of the previous page" }),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50).meta({
    description: "Maximum number of entries to return",
  }),
});
export type ActivityQuery = z.infer<typeof ActivityQuerySchema>;
