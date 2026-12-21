import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";

import activity from "#middlewares/activity.middleware";
import authMiddlewares, { adminOnly, type AuthEnv } from "#middlewares/auth.middlware";
import validator from "#middlewares/validator.middleware";
import {
  DeploymentRecordSchema,
  DeploymentSettingsSchema,
  DeploymentsQuerySchema,
  DeploymentsSchema,
} from "#schemas/deployment.schema";
import { ApiErrorSchema } from "#schemas/error.schema";
import { DeploymentIdSchema } from "#schemas/webhook.schema";
import DeploymentService from "#services/deployment.service";

const tags = ["Deployments"];

const settingsResponse = {
  description: "OK",
  content: { "application/json": { schema: resolver(DeploymentSettingsSchema) } },
};

const containerImageNotFound = {
  description: "Not Found",
  content: {
    "application/json": {
      schema: resolver(ApiErrorSchema),
      example: { message: "Container image not found" },
    },
  },
};

const deploymentController = new Hono<AuthEnv>()
  .use(...authMiddlewares)
  .get(
    "/",
    describeRoute({
      tags,
      description:
        "Get the deployments of an image to the clusters, from the most recent to the oldest. HallMaster keeps the last 100",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(DeploymentsSchema) },
          },
        },
      },
    }),
    validator("query", DeploymentsQuerySchema),
    async (c) => {
      const deployments = await DeploymentService.getAll(c.req.valid("query"));

      return c.json(deployments, 200);
    },
  )
  .get(
    "/settings",
    describeRoute({
      tags,
      description: "Get the deployment settings",
      responses: { 200: settingsResponse, 404: containerImageNotFound },
    }),
    async (c) => {
      const settings = await DeploymentService.getSettings();

      return c.json(settings, 200);
    },
  )
  .put(
    "/settings",
    describeRoute({
      tags,
      description: "Update the deployment settings",
      responses: { 200: settingsResponse, 404: containerImageNotFound },
    }),
    ...adminOnly,
    ...activity("deployments.settings"),
    validator("json", DeploymentSettingsSchema),
    async (c) => {
      const settings = await DeploymentService.updateSettings(c.req.valid("json"));
      c.set("activity", { details: settings });

      return c.json(settings, 200);
    },
  )
  .post(
    "/:id/rollback",
    describeRoute({
      tags,
      description:
        "Replace the clusters one by one in the background with the tag of a previous deployment, pulled with the saved registry credentials when it is not on the machine anymore. The saved image gets this tag once every cluster runs it. A tag is rolled back to as it is now: the tag of the live deployment is refused, since it may have been pushed again.",
      responses: {
        202: {
          description: "Rollback started",
          content: {
            "application/json": { schema: resolver(DeploymentRecordSchema) },
          },
        },
        404: {
          description: "Unknown deployment, or its tag is not on the machine nor in the registry",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              examples: {
                "Unknown deployment": {
                  value: { message: "Deployment 0b6f6f8e-7c5e-4d55-9a8f-0f4b5a1d2c3e not found" },
                },
                "Tag removed": {
                  value: { message: "Image ghcr.io/example/bot:3f2c1a9 not found" },
                },
              },
            },
          },
        },
        409: {
          description:
            "The deployment cannot be rolled back to, or another operation is running on the clusters",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              examples: {
                "Not successful": {
                  value: { message: "Only a successful deployment can be rolled back to" },
                },
                Live: { value: { message: "The clusters already run this deployment" } },
                "Live tag": {
                  value: {
                    message:
                      "The clusters already run the tag latest, which may have been pushed again since: roll back to another tag, such as a commit hash",
                  },
                },
                "Another image": {
                  value: {
                    message:
                      "Only a deployment of the saved image ghcr.io/example/bot can be rolled back to",
                  },
                },
                Busy: {
                  value: {
                    message: "Another operation is running on the clusters, retry once it is done",
                  },
                },
              },
            },
          },
        },
        424: {
          description:
            "Docker could not pull the tag, or the registry refused the saved credentials",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: {
                message:
                  "Registry ghcr.io refused the saved credentials: unauthorized: authentication required",
              },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("deployments.rollback"),
    validator("param", DeploymentIdSchema),
    async (c) => {
      const deployment = await DeploymentService.rollBack(c.req.valid("param").id, c.get("user"));
      c.set("activity", {
        details: { image: `${deployment.serverName}/${deployment.image}:${deployment.tag}` },
      });

      return c.json(deployment, 202);
    },
  );

export default deploymentController;
