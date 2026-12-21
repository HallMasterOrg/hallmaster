import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";

import activity from "#middlewares/activity.middleware";
import authMiddlewares, { adminOnly } from "#middlewares/auth.middlware";
import validator from "#middlewares/validator.middleware";
import { ApiErrorSchema } from "#schemas/error.schema";
import { ProxySchema, ProxySettingsSchema, ProxyStatsSchema } from "#schemas/proxy.schema";
import ProxyService from "#services/proxy.service";

const tags = ["Proxy"];

const proxyResponse = {
  description: "OK",
  content: { "application/json": { schema: resolver(ProxySchema) } },
};

const proxyController = new Hono()
  .use(...authMiddlewares)
  .get(
    "/",
    describeRoute({
      tags,
      description: "Get the settings and the state of the Discord API proxy",
      responses: { 200: proxyResponse },
    }),
    async (c) => {
      const proxy = await ProxyService.get();

      return c.json(proxy, 200);
    },
  )
  .put(
    "/",
    describeRoute({
      tags,
      description:
        "Turn the Discord API proxy on or off and set its global limit, the clusters follow on their next deployment",
      responses: {
        200: proxyResponse,
        400: {
          description: "Bad Request",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: {
                message: "Validation failed",
                issues: [{ path: "globalLimit", message: "Allow at least 1 request per second" }],
              },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: {
                message:
                  "The proxy could not start: Docker Engine API returned a 500 pull access denied",
              },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("proxy.update"),
    validator("json", ProxySettingsSchema),
    async (c) => {
      const proxy = await ProxyService.update(c.req.valid("json"));
      c.set("activity", { details: { enabled: proxy.enabled, globalLimit: proxy.globalLimit } });

      return c.json(proxy, 200);
    },
  )
  .post(
    "/upgrade",
    describeRoute({
      tags,
      description:
        "Pull the image of the proxy again and swap the container without cutting the clusters off",
      responses: {
        200: proxyResponse,
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Docker Engine API returned a 500 pull access denied" },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("proxy.upgrade"),
    async (c) => {
      const proxy = await ProxyService.upgrade();
      c.set("activity", { details: { image: proxy.image } });

      return c.json(proxy, 200);
    },
  )
  .get(
    "/stats",
    describeRoute({
      tags,
      description: "Get the latest figures of the proxy and the last hour of history",
      responses: {
        200: {
          description: "OK",
          content: { "application/json": { schema: resolver(ProxyStatsSchema) } },
        },
      },
    }),
    (c) => c.json(ProxyService.stats(), 200),
  );

export default proxyController;
