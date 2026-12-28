import z from "zod";

export const GitHubReleaseSchema = z.object({
  tag_name: z.string().regex(/^v?\d+\.\d+\.\d+$/),
  html_url: z.url({ protocol: /^https$/ }),
});

export const UpdateSchema = z.object({
  current: z.string().nullable().meta({
    description: "Version of this instance, null when it was built from the source",
    example: "0.1.0",
  }),
  available: z
    .object({
      version: z.string().meta({ example: "0.2.0" }),
      url: z.url().meta({ description: "Release notes" }),
    })
    .nullable()
    .meta({ description: "Newer version, null when there is none or when it could not be read" }),
});
export type Update = z.infer<typeof UpdateSchema>;
