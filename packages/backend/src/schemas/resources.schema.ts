import z from "zod";

import { ClusterIdSchema } from "./cluster.schema";

export const MEMORY_LIMIT_MIN_MB = 64;
export const MEMORY_LIMIT_MAX_MB = 1_048_576;
export const CPU_LIMIT_MIN = 0.1;
export const CPU_LIMIT_MAX = 512;

export const ResourceLimitsSchema = z.object({
  memoryLimitMb: z
    .number()
    .int("Use a whole number of MB")
    .min(MEMORY_LIMIT_MIN_MB, `Give each cluster at least ${MEMORY_LIMIT_MIN_MB} MB`)
    .max(MEMORY_LIMIT_MAX_MB, "Use at most 1 TB")
    .nullable()
    .meta({ description: "Memory limit of each cluster in MB, or null for no limit" }),
  cpuLimit: z
    .number()
    .min(CPU_LIMIT_MIN, `Give each cluster at least ${CPU_LIMIT_MIN} core`)
    .max(CPU_LIMIT_MAX, `Use at most ${CPU_LIMIT_MAX} cores`)
    .multipleOf(0.01, "Use at most two decimals")
    .nullable()
    .meta({ description: "CPU limit of each cluster in cores, or null for no limit" }),
});
export type ResourceLimits = z.infer<typeof ResourceLimitsSchema>;

export const ResourceSuggestionSchema = z.object({
  clusterId: ClusterIdSchema.meta({ description: "Cluster that used the most" }),
  days: z.number().int().positive().meta({ description: "Days of history the peak covers" }),
  peak: z.number().nonnegative().meta({ description: "Highest usage over these days" }),
  suggested: z.number().positive().meta({ description: "Suggested limit, the peak plus a margin" }),
});
export type ResourceSuggestion = z.infer<typeof ResourceSuggestionSchema>;

export const ResourcesSchema = ResourceLimitsSchema.extend({
  unsynced: z.array(ClusterIdSchema).meta({
    description: "Clusters whose container does not have the saved limits",
  }),
  suggestions: z
    .object({
      memoryMb: ResourceSuggestionSchema.nullable(),
      cpu: ResourceSuggestionSchema.nullable(),
    })
    .meta({
      description:
        "Limits suggested from the stats history, in MB and cores, null without enough history",
    }),
});
export type Resources = z.infer<typeof ResourcesSchema>;

export const ResourcesUpdateSchema = ResourcesSchema.extend({
  failed: z
    .array(
      z.object({
        id: ClusterIdSchema,
        reason: z.string().meta({ description: "Why Docker refused the new limits" }),
      }),
    )
    .meta({ description: "Running clusters the new limits could not be applied to" }),
});
export type ResourcesUpdate = z.infer<typeof ResourcesUpdateSchema>;
