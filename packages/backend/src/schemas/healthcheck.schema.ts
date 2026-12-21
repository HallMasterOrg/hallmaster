import z from "zod";

const seconds = (min: number, max: number) =>
  z.number().int("Use a whole number of seconds").min(min, `Use at least ${min} s`).max(max);

export const HealthcheckSettingsSchema = z.object({
  command: z.string().trim().max(1_024).nullable().meta({
    description:
      "Shell command run inside each cluster container, healthy when it exits with 0. Overrides the image's HEALTHCHECK, empty or null to keep it",
  }),
  startPeriodSeconds: seconds(0, 3_600).meta({
    description:
      "Time a cluster gets to connect before failed checks count. It is checked every 2 seconds meanwhile",
  }),
  readyDelaySeconds: seconds(0, 3_600).nullable().meta({
    description:
      "Without a healthcheck, how long a cluster must keep running to count as ready. Null uses the server default",
  }),
  readyTimeoutSeconds: seconds(10, 86_400).nullable().meta({
    description:
      "How long a deployment waits for a cluster to be ready before giving up. Null uses the server default",
  }),
});
export type HealthcheckSettings = z.infer<typeof HealthcheckSettingsSchema>;

export const HealthcheckSchema = HealthcheckSettingsSchema.extend({
  imageHealthcheck: z.string().nullable().meta({
    description: "Command of the saved image's HEALTHCHECK, null when it has none",
  }),
  defaults: z
    .object({
      readyDelaySeconds: z.number().int().nonnegative(),
      readyTimeoutSeconds: z.number().int().positive(),
    })
    .meta({ description: "Server defaults used when the ready delay or timeout is null" }),
});
export type Healthcheck = z.infer<typeof HealthcheckSchema>;
