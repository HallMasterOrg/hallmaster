import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";

import activity from "#middlewares/activity.middleware";
import authMiddlewares, { ownerOnly, type AuthEnv } from "#middlewares/auth.middlware";
import validator from "#middlewares/validator.middleware";
import { ApiErrorSchema } from "#schemas/error.schema";
import {
  AddUserSchema,
  UpdateUserRoleSchema,
  UserIdParamSchema,
  UserSchema,
  UsersSchema,
} from "#schemas/user.schema";
import ActivityService from "#services/activity.service";
import UserService from "#services/user.service";

const tags = ["Users"];

const notFound = {
  description: "Not Found",
  content: {
    "application/json": {
      schema: resolver(ApiErrorSchema),
      example: { message: "User not found" },
    },
  },
};

const userController = new Hono<AuthEnv>()
  .use(...authMiddlewares)
  .get(
    "/",
    describeRoute({
      tags,
      description: "List the users who can access the instance",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(UsersSchema) },
          },
        },
      },
    }),
    async (c) => c.json(await UserService.getAll()),
  )
  .post(
    "/",
    describeRoute({
      tags,
      description: "Give a Discord account access to the instance, as an admin or a viewer",
      responses: {
        201: {
          description: "Created",
          content: {
            "application/json": { schema: resolver(UserSchema) },
          },
        },
        400: {
          description: "Bad Request",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              examples: {
                "Unknown user": { value: { message: "No Discord user has this ID" } },
                Bot: { value: { message: "A bot cannot be an admin" } },
              },
            },
          },
        },
        409: {
          description: "Conflict",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              examples: {
                "Already an admin": {
                  value: { message: "This Discord account can already log in" },
                },
                "No bot": { value: { message: "Register the bot before adding admins" } },
              },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Discord API is unreachable or timed out" },
            },
          },
        },
      },
    }),
    ...ownerOnly,
    ...activity("user.add"),
    validator("json", AddUserSchema),
    async (c) => {
      const { id, role } = c.req.valid("json");
      const user = await UserService.addMember(id, role);
      c.set("activity", {
        target: { id: user.id, name: ActivityService.userName(user) },
        details: { role },
      });

      return c.json(user, 201);
    },
  )
  .post(
    "/discord-team",
    describeRoute({
      tags,
      description:
        "Give access to the members of the bot's Discord team who cannot log in yet. Members who accepted their invitation are added: admins and developers as admins, read-only members as viewers. Nobody is removed and the role of a member who can already log in stays the same",
      responses: {
        200: {
          description: "The members who were added",
          content: {
            "application/json": { schema: resolver(UsersSchema) },
          },
        },
        409: {
          description: "Conflict",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              examples: {
                "No team": { value: { message: "The bot does not belong to a Discord team" } },
                "No bot": { value: { message: "Register the bot before adding admins" } },
              },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Discord API is unreachable or timed out" },
            },
          },
        },
      },
    }),
    ...ownerOnly,
    ...activity("user.team-sync"),
    async (c) => {
      const users = await UserService.addDiscordTeam();
      c.set("activity", {
        details: {
          added: users.map((user) => ActivityService.userName(user)),
          viewers: users
            .filter(({ role }) => role === "VIEWER")
            .map((user) => ActivityService.userName(user)),
        },
      });

      return c.json(users);
    },
  )
  .delete(
    "/:id",
    describeRoute({
      tags,
      description: "Remove the access of an admin or a viewer",
      responses: {
        204: { description: "No Content" },
        400: {
          description: "Bad Request",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "The owner cannot be removed" },
            },
          },
        },
        404: notFound,
      },
    }),
    ...ownerOnly,
    ...activity("user.remove"),
    validator("param", UserIdParamSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const user = await UserService.removeMember(id);
      c.set("activity", { target: { id, name: ActivityService.userName(user) } });

      return c.body(null, 204);
    },
  )
  .put(
    "/:id/role",
    describeRoute({
      tags,
      description: "Make a member an admin or a viewer",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(UserSchema) },
          },
        },
        400: {
          description: "Bad Request",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "The owner keeps their role, hand the instance over instead" },
            },
          },
        },
        404: notFound,
      },
    }),
    ...ownerOnly,
    ...activity("user.role"),
    validator("param", UserIdParamSchema),
    validator("json", UpdateUserRoleSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const { role } = c.req.valid("json");
      const { user, previousRole } = await UserService.changeRole(id, role);
      c.set("activity", {
        target: { id, name: ActivityService.userName(user) },
        details: { from: previousRole, to: user.role },
      });

      return c.json(user);
    },
  )
  .post(
    "/:id/ownership",
    describeRoute({
      tags,
      description:
        "Make an admin the owner of the instance. The current owner becomes an admin. A viewer has to be made an admin first",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(UsersSchema) },
          },
        },
        400: {
          description: "Bad Request",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              examples: {
                Owner: { value: { message: "This user is already the owner" } },
                Viewer: {
                  value: { message: "Make this viewer an admin before handing the instance over" },
                },
              },
            },
          },
        },
        404: notFound,
        409: {
          description: "Conflict",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              examples: {
                Owner: { value: { message: "You are no longer the owner" } },
                Member: { value: { message: "This member is no longer an admin" } },
              },
            },
          },
        },
      },
    }),
    ...ownerOnly,
    ...activity("user.ownership"),
    validator("param", UserIdParamSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const users = await UserService.transferOwnership(c.get("user"), id);
      const owner = users.find((user) => user.id === id);
      c.set("activity", {
        target: { id, name: owner === undefined ? null : ActivityService.userName(owner) },
      });

      return c.json(users);
    },
  );

export default userController;
