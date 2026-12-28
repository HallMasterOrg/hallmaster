import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";

import authMiddlewares from "#middlewares/auth.middlware";
import { UpdateSchema } from "#schemas/update.schema";
import UpdateService from "#services/update.service";

const tags = ["Update"];

const updateController = new Hono().use(...authMiddlewares).get(
  "/",
  describeRoute({
    tags,
    description: "Get the version of this instance and the newer one, if there is any",
    responses: {
      200: {
        description: "OK",
        content: {
          "application/json": { schema: resolver(UpdateSchema) },
        },
      },
    },
  }),
  async (c) => c.json(await UpdateService.get(), 200),
);

export default updateController;
