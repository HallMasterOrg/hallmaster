import { describeRoute, resolver } from "hono-openapi";
import { createMiddleware } from "hono/factory";
import { jwt, type JwtVariables } from "hono/jwt";

import { ForbiddenException, UnauthorizedException } from "#exceptions/http-exceptions";
import env from "#lib/env";
import type { User, UserRole } from "#prisma/client";
import UserRepository from "#repositories/user.repository";
import { ApiErrorSchema } from "#schemas/error.schema";

export type AuthEnv = {
  Variables: JwtVariables<{ sub: User["id"] }> & { user: User };
};

const authMiddlewares = [
  describeRoute({
    responses: {
      401: {
        description:
          "Route is protected by an Authorization header that is either not provided or invalid",
        content: {
          "application/json": {
            schema: resolver(ApiErrorSchema),
            example: { message: "Unauthorized" },
          },
        },
      },
    },
    security: [
      {
        bearerAuth: [],
      },
    ],
  }),
  jwt({
    secret: env.SECRET,
    alg: "HS256",
  }),
  createMiddleware<AuthEnv>(async (c, next) => {
    const user = await UserRepository.findById(c.get("jwtPayload").sub);
    if (user === null) throw new UnauthorizedException({ message: "Unauthorized" });

    c.set("user", user);
    await next();
  }),
] as const;

export const ownerOnly = [
  describeRoute({
    responses: {
      403: {
        description: "Forbidden",
        content: {
          "application/json": {
            schema: resolver(ApiErrorSchema),
            example: { message: "Only the owner can manage the members" },
          },
        },
      },
    },
  }),
  createMiddleware<AuthEnv>(async (c, next) => {
    if (c.get("user").role !== "OWNER") {
      throw new ForbiddenException({ message: "Only the owner can manage the members" });
    }

    await next();
  }),
] as const;

const MANAGER_ROLES: ReadonlySet<UserRole> = new Set(["OWNER", "ADMIN"]);

export const adminOnly = [
  describeRoute({
    responses: {
      403: {
        description: "Forbidden",
        content: {
          "application/json": {
            schema: resolver(ApiErrorSchema),
            example: { message: "Viewers can't make changes" },
          },
        },
      },
    },
  }),
  createMiddleware<AuthEnv>(async (c, next) => {
    if (!MANAGER_ROLES.has(c.get("user").role)) {
      throw new ForbiddenException({ message: "Viewers can't make changes" });
    }

    await next();
  }),
] as const;

export default authMiddlewares;
