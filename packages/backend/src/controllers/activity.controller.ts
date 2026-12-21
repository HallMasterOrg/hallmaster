import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";

import authMiddlewares from "#middlewares/auth.middlware";
import validator from "#middlewares/validator.middleware";
import {
  ActivityActorsSchema,
  ActivityPageSchema,
  ActivityQuerySchema,
} from "#schemas/activity.schema";
import ActivityService from "#services/activity.service";

const tags = ["Activity"];

const activityController = new Hono()
  .use(...authMiddlewares)
  .get(
    "/",
    describeRoute({
      tags,
      description:
        "List the changes made to the instance, the newest first. Entries are kept 90 days and never hold a secret",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(ActivityPageSchema) },
          },
        },
      },
    }),
    validator("query", ActivityQuerySchema),
    async (c) => {
      const page = await ActivityService.getPage(c.req.valid("query"));

      return c.json(page, 200);
    },
  )
  .get(
    "/actors",
    describeRoute({
      tags,
      description:
        "List everyone found in the activity log, members who were removed since included",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(ActivityActorsSchema) },
          },
        },
      },
    }),
    async (c) => {
      const actors = await ActivityService.getActors();

      return c.json(actors, 200);
    },
  );

export default activityController;
