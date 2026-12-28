import z from "zod";

export const RestartSettingsSchema = z.object({
  autoRestart: z.boolean().meta({
    description: "Whether a cluster that should run is started again when it stops on its own",
  }),
});
export type RestartSettings = z.infer<typeof RestartSettingsSchema>;
