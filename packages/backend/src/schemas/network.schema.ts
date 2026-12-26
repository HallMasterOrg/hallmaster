import z from "zod";

const NetworkNameSchema = z.string().trim().min(1).max(255);

export const ClusterNetworksSchema = z.object({
  networks: z
    .array(NetworkNameSchema)
    .max(20, "Use at most 20 networks")
    .transform((names) => [...new Set(names)].sort())
    .meta({
      description:
        "Existing Docker networks every cluster joins, on top of the one HallMaster gives it",
    }),
});
export type ClusterNetworks = z.infer<typeof ClusterNetworksSchema>;

export const ClusterNetworksViewSchema = z.object({
  networks: z.array(z.string()).meta({ description: "Saved networks" }),
  available: z
    .array(
      z.object({
        name: z.string(),
        internal: z.boolean().meta({ description: "Whether the network has no internet access" }),
      }),
    )
    .meta({ description: "Networks of the host the clusters can join" }),
});
export type ClusterNetworksView = z.infer<typeof ClusterNetworksViewSchema>;
