import z from "zod";

import { DeploymentStatusSchema } from "./webhook.schema";

export const DeploymentSourceSchema = z
  .enum(["DASHBOARD", "CI", "ROLLBACK", "AUTO_ROLLBACK"])
  .meta({
    description:
      "DASHBOARD: the Redeploy clusters button, CI: the deploy webhook, ROLLBACK: a rollback from the dashboard, AUTO_ROLLBACK: a rollback started by HallMaster after a failed deployment",
  });
export type DeploymentSource = z.infer<typeof DeploymentSourceSchema>;

export const DeploymentRecordSchema = z.object({
  id: z.uuid().meta({ description: "Deployment ID" }),
  serverName: z.string().meta({ description: "Registry of the deployed image" }),
  image: z.string().meta({ description: "Name of the deployed image" }),
  tag: z.string().meta({ description: "Tag of the deployed image" }),
  status: DeploymentStatusSchema,
  message: z.string().nullable().meta({ description: "Why the deployment failed" }),
  source: DeploymentSourceSchema,
  triggeredBy: z
    .object({
      id: z.string().meta({ description: "Discord ID of the user" }),
      name: z.string().meta({ description: "Name of the user when they started the deployment" }),
    })
    .nullable()
    .meta({ description: "Who started the deployment, null for the CI and HallMaster itself" }),
  rolledBackToId: z.uuid().nullable().meta({
    description: "For a rollback, the deployment it went back to, null once it is pruned",
  }),
  startedAt: z.iso.datetime().meta({ description: "When the deployment started" }),
  finishedAt: z.iso
    .datetime()
    .nullable()
    .meta({ description: "When the deployment ended, null while it runs" }),
  live: z.boolean().meta({ description: "Whether the clusters run this deployment" }),
  rollbackable: z.boolean().meta({
    description:
      "Whether it can be rolled back to: it succeeded, ran the saved image, and is neither live nor of the live tag",
  }),
});
export type DeploymentRecord = z.infer<typeof DeploymentRecordSchema>;

export const DeploymentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional().default(1).meta({
    description: "Page to return, from 1",
  }),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20).meta({
    description: "Number of deployments per page",
  }),
});
export type DeploymentsQuery = z.infer<typeof DeploymentsQuerySchema>;

export const DeploymentsSchema = z.object({
  items: z.array(DeploymentRecordSchema).meta({
    description: "Deployments from the most recent to the oldest",
  }),
  total: z.number().int().nonnegative().meta({
    description: "Number of deployments kept, HallMaster keeps the last 100",
  }),
});
export type Deployments = z.infer<typeof DeploymentsSchema>;

export const DeploymentSettingsSchema = z.object({
  autoRollback: z.boolean().meta({
    description:
      "Whether HallMaster redeploys the last successful deployment when a failed deployment could not bring every cluster back to its previous container",
  }),
});
export type DeploymentSettings = z.infer<typeof DeploymentSettingsSchema>;
