import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";

import activity from "#middlewares/activity.middleware";
import authMiddlewares, { adminOnly } from "#middlewares/auth.middlware";
import validator from "#middlewares/validator.middleware";
import { ApiErrorSchema } from "#schemas/error.schema";
import { StatusPageSettingsSchema, UpdateStatusPageSchema } from "#schemas/status-page.schema";
import StatusPageService from "#services/status-page.service";

const tags = ["Status page"];

const settingsResponse = {
  description: "OK",
  content: { "application/json": { schema: resolver(StatusPageSettingsSchema) } },
};

const botNotFound = {
  description: "Not Found",
  content: {
    "application/json": {
      schema: resolver(ApiErrorSchema),
      example: { message: "Bot not found" },
    },
  },
};

const statusPageController = new Hono()
  .use(...authMiddlewares)
  .get(
    "/",
    describeRoute({
      tags,
      description: "Get the settings of the public status page",
      responses: { 200: settingsResponse, 404: botNotFound },
    }),
    async (c) => {
      const settings = await StatusPageService.getSettings();

      return c.json(settings, 200);
    },
  )
  .put(
    "/",
    describeRoute({
      tags,
      description: "Turn the public status page on or off and set what it shows",
      responses: { 200: settingsResponse, 404: botNotFound },
    }),
    ...adminOnly,
    ...activity("status-page.update"),
    validator("json", UpdateStatusPageSchema),
    async (c) => {
      const settings = await StatusPageService.updateSettings(c.req.valid("json"));
      c.set("activity", { details: { enabled: settings.enabled } });

      return c.json(settings, 200);
    },
  );

export default statusPageController;
