import { Hono, type MiddlewareHandler } from "hono";
import { describe, expect, it, vi } from "vitest";

import { adminOnly, ownerOnly, type AuthEnv } from "#middlewares/auth.middlware";
import type { UserRole } from "#prisma/client";

vi.mock("#lib/env", () => ({ default: { SECRET: "unit-secret", PORT: 3000 } }));

vi.mock("#repositories/user.repository", () => ({ default: { findById: vi.fn() } }));

function guardedBy(role: UserRole, guard: readonly MiddlewareHandler<AuthEnv>[]) {
  const app = new Hono<AuthEnv>()
    .use(async (c, next) => {
      c.set("user", {
        id: "111111111111111111",
        username: "user",
        displayName: null,
        avatar: null,
        role,
        createdAt: new Date(),
      });
      await next();
    })
    .use(...guard)
    .post("/", (c) => c.body(null, 204));

  return app.request("/", { method: "POST" });
}

describe("admin only", () => {
  it.each(["OWNER", "ADMIN"] as const)("lets the %s make changes", async (role) => {
    expect((await guardedBy(role, adminOnly)).status).toBe(204);
  });

  it("refuses a viewer", async () => {
    const response = await guardedBy("VIEWER", adminOnly);

    expect(response.status).toBe(403);
    expect(await response.text()).toBe("Viewers can't make changes");
  });
});

describe("owner only", () => {
  it("lets the owner manage the members", async () => {
    expect((await guardedBy("OWNER", ownerOnly)).status).toBe(204);
  });

  it.each(["ADMIN", "VIEWER"] as const)("refuses the %s", async (role) => {
    expect((await guardedBy(role, ownerOnly)).status).toBe(403);
  });
});
