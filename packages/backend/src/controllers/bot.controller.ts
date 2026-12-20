import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";

import activity from "#middlewares/activity.middleware";
import authMiddlewares from "#middlewares/auth.middlware";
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
import { EnvironmentSchema } from "#schemas/environment.schema";
import { ApiErrorSchema } from "#schemas/error.schema";
import BotService from "#services/bot.service";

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
      description: "Get the number of shards recommended by Discord",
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
      const recommendedShards = await BotService.recommendedShards();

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
      description: "Get the environment variables of the bot",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(EnvironmentSchema) },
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
      const environment = await BotService.getEnvironment();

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
    ...activity("webhook.token"),
    async (c) => {
      const token = await BotService.regenerateWebhookToken();

      return c.json(token, 200);
    },
  );

export default botController;
