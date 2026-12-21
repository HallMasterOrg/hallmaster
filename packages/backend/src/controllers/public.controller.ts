import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";

import { ApiErrorSchema } from "#schemas/error.schema";
import { PublicStatusSchema } from "#schemas/status-page.schema";
import StatusPageService from "#services/status-page.service";

const tags = ["Public"];

const publicController = new Hono().get(
  "/status",
  describeRoute({
    tags,
    description:
      "Get the public status of the bot: its clusters, their uptime over 90 days and the incidents. Needs no session, and is computed at most every 30 seconds",
    responses: {
      200: {
        description: "OK",
        content: {
          "application/json": { schema: resolver(PublicStatusSchema) },
        },
      },
      404: {
        description: "The status page is turned off, or no bot is registered",
        content: {
          "application/json": {
            schema: resolver(ApiErrorSchema),
            example: { message: "Route not found" },
          },
        },
      },
    },
  }),
  async (c) => {
    const status = await StatusPageService.getPublic();
    c.header("Cache-Control", "public, max-age=30");

    return c.json(status, 200);
  },
);

export default publicController;
