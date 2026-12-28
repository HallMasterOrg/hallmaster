import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";

import activity from "#middlewares/activity.middleware";
import authMiddlewares, { adminOnly, ownerOnly } from "#middlewares/auth.middlware";
import validator from "#middlewares/validator.middleware";
import {
  BotDiscordProfileSchema,
  BotSchema,
  ContainerImageSchema,
  CreateBotSchema,
  RecommendedShardsSchema,
  WebhookStatusSchema,
  WebhookTokenSchema,
} from "#schemas/bot.schema";
import { EnvironmentSchema, EnvironmentViewSchema } from "#schemas/environment.schema";
import { ApiErrorSchema } from "#schemas/error.schema";
import { HealthcheckSchema, HealthcheckSettingsSchema } from "#schemas/healthcheck.schema";
import { ClusterNetworksSchema, ClusterNetworksViewSchema } from "#schemas/network.schema";
import {
  ResourceLimitsSchema,
  ResourcesSchema,
  ResourcesUpdateSchema,
} from "#schemas/resources.schema";
import { RestartSettingsSchema } from "#schemas/restart.schema";
import BotService from "#services/bot.service";
import HealthcheckService from "#services/healthcheck.service";
import NetworkService from "#services/network.service";
import ResourcesService from "#services/resources.service";
import RestartService from "#services/restart.service";
import ShardRecommendationService from "#services/shard-recommendation.service";

const tags = ["Bot"];

const botController = new Hono()
  .use(...authMiddlewares)
  .post(
    "/",
    describeRoute({
      tags,
      description: "Register a bot",
      responses: {
        201: {
          description: "Created",
          content: {
            "application/json": { schema: resolver(BotSchema) },
          },
        },
        409: {
          description: "Conflict",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "A bot is already registered" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              examples: {
                "Unreachable or timed out": {
                  value: { message: "Discord API is unreachable or timed out" },
                },
                "Invalid token": { value: { message: "Invalid Discord bot token" } },
                Unexpected: {
                  value: { message: "Discord API returned an unexpected response body" },
                },
              },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("bot.register"),
    validator("json", CreateBotSchema),
    async (c) => {
      const data = c.req.valid("json");
      const bot = await BotService.create(data);

      return c.json(bot, 201);
    },
  )
  .get(
    "/",
    describeRoute({
      tags,
      description: "Get the registered bot",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(BotSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Bot not found" },
            },
          },
        },
      },
    }),
    async (c) => {
      const bot = await BotService.get();

      return c.json(bot);
    },
  )
  .put(
    "/",
    describeRoute({
      tags,
      description: "Update bot",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(BotSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Bot not found" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Invalid response from the Discord API" },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("bot.token"),
    validator("json", CreateBotSchema),
    async (c) => {
      const data = c.req.valid("json");
      const bot = await BotService.update(data);

      return c.json(bot, 200);
    },
  )
  .delete(
    "/",
    describeRoute({
      tags,
      description: "Delete bot",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(BotSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Bot not found" },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("bot.remove"),
    async (c) => {
      const bot = await BotService.delete();

      return c.json(bot, 200);
    },
  )
  .get(
    "/profile",
    describeRoute({
      tags,
      description: "Get bot Discord profile",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(BotDiscordProfileSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Bot not found" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              examples: {
                "Unreachable or timed out": {
                  value: { message: "Discord API is unreachable or timed out" },
                },
                "Invalid token": { value: { message: "Invalid Discord bot token" } },
                Unexpected: {
                  value: { message: "Discord API returned an unexpected response body" },
                },
              },
            },
          },
        },
      },
    }),
    async (c) => {
      const profile = await BotService.discordProfile();

      return c.json(profile, 200);
    },
  )
  .get(
    "/recommended-shards",
    describeRoute({
      tags,
      description: "Get the number of shards recommended by Discord, refreshed every 6 hours",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(RecommendedShardsSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Bot not found" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              examples: {
                "Unreachable or timed out": {
                  value: { message: "Discord API is unreachable or timed out" },
                },
                "Invalid token": { value: { message: "Invalid Discord bot token" } },
                Unexpected: {
                  value: { message: "Discord API returned an unexpected response body" },
                },
              },
            },
          },
        },
      },
    }),
    async (c) => {
      const recommendedShards = await ShardRecommendationService.get();

      return c.json(recommendedShards, 200);
    },
  )
  .get(
    "/container-image",
    describeRoute({
      tags,
      description: "Get the registered container image",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(ContainerImageSchema.omit({ password: true })) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Container image not found" },
            },
          },
        },
      },
    }),
    async (c) => {
      const containerImage = await BotService.getContainerImage();

      return c.json(containerImage, 200);
    },
  )
  .post(
    "/container-image",
    describeRoute({
      tags,
      description: "Register a container image",
      responses: {
        201: {
          description: "Created",
          content: {
            "application/json": { schema: resolver(ContainerImageSchema.omit({ password: true })) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Bot not found" },
            },
          },
        },
        409: {
          description: "Conflict",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "A container image is already registered" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Docker Engine API returned an unexpected response" },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("bot.image"),
    validator("json", ContainerImageSchema),
    async (c) => {
      const data = c.req.valid("json");
      const containerImage = await BotService.createContainerImage(data);
      c.set("activity", { details: { image: containerImage.url } });

      return c.json(containerImage, 201);
    },
  )
  .put(
    "/container-image",
    describeRoute({
      tags,
      description: "Update container image",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(ContainerImageSchema.omit({ password: true })) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Container image not found" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Docker Engine API returned an unexpected response" },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("bot.image"),
    validator("json", ContainerImageSchema),
    async (c) => {
      const data = c.req.valid("json");
      const containerImage = await BotService.updateContainerImage(data);
      c.set("activity", { details: { image: containerImage.url } });

      return c.json(containerImage, 200);
    },
  )
  .get(
    "/environment",
    describeRoute({
      tags,
      description:
        "Get the environment variables of the bot. Viewers only get the names, with null values",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(EnvironmentViewSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Bot not found" },
            },
          },
        },
      },
    }),
    async (c) => {
      const environment = await BotService.getEnvironment(c.get("user").role);

      return c.json(environment, 200);
    },
  )
  .put(
    "/environment",
    describeRoute({
      tags,
      description:
        "Replace the environment variables of the bot, applied when the clusters are next deployed",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(EnvironmentSchema) },
          },
        },
        400: {
          description: "Bad Request",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: {
                message: "Validation failed",
                issues: [{ path: "variables.0.key", message: "Reserved by HallMaster" }],
              },
            },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Bot not found" },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("bot.environment"),
    validator("json", EnvironmentSchema),
    async (c) => {
      const body = c.req.valid("json");
      const { changes, ...environment } = await BotService.updateEnvironment(body);
      c.set("activity", { details: changes });

      return c.json(environment, 200);
    },
  )
  .get(
    "/webhook",
    describeRoute({
      tags,
      description: "Tell whether the deploy webhook has a token",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(WebhookStatusSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Bot not found" },
            },
          },
        },
      },
    }),
    async (c) => {
      const webhook = await BotService.getWebhook();

      return c.json(webhook, 200);
    },
  )
  .post(
    "/webhook/token",
    describeRoute({
      tags,
      description:
        "Generate a deploy webhook token, shown only in this response. The previous token stops working",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(WebhookTokenSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Bot not found" },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("webhook.token"),
    async (c) => {
      const token = await BotService.regenerateWebhookToken();

      return c.json(token, 200);
    },
  )
  .get(
    "/resources",
    describeRoute({
      tags,
      description:
        "Get the memory and CPU limits of the clusters, the clusters missing them and limits suggested from the stats history",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(ResourcesSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Container image not found" },
            },
          },
        },
      },
    }),
    async (c) => {
      const resources = await ResourcesService.get();

      return c.json(resources, 200);
    },
  )
  .put(
    "/resources",
    describeRoute({
      tags,
      description:
        "Save the memory and CPU limits of the clusters and apply them to their containers right away. Clusters Docker refused are listed in failed",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(ResourcesUpdateSchema) },
          },
        },
        400: {
          description: "Bad Request",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "The host has 8 CPUs, use at most 8 cores" },
            },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Container image not found" },
            },
          },
        },
        409: {
          description: "Conflict",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: {
                message: "Another operation is running on the clusters, retry once it is done",
              },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("bot.resources"),
    validator("json", ResourceLimitsSchema),
    async (c) => {
      const body = c.req.valid("json");
      const resources = await ResourcesService.update(body);
      c.set("activity", {
        details: {
          memoryLimitMb: resources.memoryLimitMb,
          cpuLimit: resources.cpuLimit,
          failed: resources.failed.map(({ id }) => id),
        },
      });

      return c.json(resources, 200);
    },
  )
  .get(
    "/networks",
    describeRoute({
      tags,
      description: "Get the extra Docker networks of the clusters and the ones they can join",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(ClusterNetworksViewSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Container image not found" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Docker Engine API returned an unexpected response" },
            },
          },
        },
      },
    }),
    async (c) => c.json(await NetworkService.get(), 200),
  )
  .put(
    "/networks",
    describeRoute({
      tags,
      description:
        "Save the extra Docker networks of the clusters. They apply when the clusters are next deployed",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(ClusterNetworksViewSchema) },
          },
        },
        400: {
          description: "Bad Request",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: {
                message: "The clusters cannot join backend: no such Docker network on this host",
              },
            },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Container image not found" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Docker Engine API returned an unexpected response" },
            },
          },
        },
      },
    }),
    ...ownerOnly,
    ...activity("bot.networks"),
    validator("json", ClusterNetworksSchema),
    async (c) => {
      const view = await NetworkService.update(c.req.valid("json"));
      c.set("activity", { details: { networks: view.networks } });

      return c.json(view, 200);
    },
  )
  .get(
    "/restarts",
    describeRoute({
      tags,
      description: "Get whether the clusters start again when they stop on their own",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(RestartSettingsSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Container image not found" },
            },
          },
        },
      },
    }),
    async (c) => c.json(await RestartService.getSettings(), 200),
  )
  .put(
    "/restarts",
    describeRoute({
      tags,
      description:
        "Choose whether the clusters start again when they stop on their own. HallMaster waits longer before each try and gives up after 5 restarts",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(RestartSettingsSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Container image not found" },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("bot.restarts"),
    validator("json", RestartSettingsSchema),
    async (c) => {
      const settings = await RestartService.updateSettings(c.req.valid("json"));
      c.set("activity", { details: settings });

      return c.json(settings, 200);
    },
  )
  .get(
    "/healthcheck",
    describeRoute({
      tags,
      description:
        "Get the healthcheck given to the clusters, the image's own HEALTHCHECK and how a deployment waits for a cluster to be ready. Viewers get no command text, only where the healthcheck comes from",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(HealthcheckSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Container image not found" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Docker Engine API returned an unexpected response" },
            },
          },
        },
      },
    }),
    async (c) => {
      const healthcheck = await HealthcheckService.get(c.get("user").role);

      return c.json(healthcheck, 200);
    },
  )
  .put(
    "/healthcheck",
    describeRoute({
      tags,
      description:
        "Save the healthcheck and the readiness timing. A new healthcheck applies when the clusters are next deployed",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(HealthcheckSchema) },
          },
        },
        400: {
          description: "Bad Request",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: {
                message: "Validation failed",
                issues: [{ path: "readyTimeoutSeconds", message: "Use at least 10 s" }],
              },
            },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Container image not found" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Docker Engine API returned an unexpected response" },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("bot.healthcheck"),
    validator("json", HealthcheckSettingsSchema),
    async (c) => {
      const body = c.req.valid("json");
      const { healthcheck, commandChanged } = await HealthcheckService.update(body);
      c.set("activity", { details: { commandChanged } });

      return c.json(healthcheck, 200);
    },
  );

export default botController;
