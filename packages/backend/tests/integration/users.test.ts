import { beforeEach, describe, expect, it, vi } from "vitest";

import prisma from "#lib/database";
import UserRepository from "#repositories/user.repository";
import DiscordService from "#services/discord.service";

import {
  ADMIN,
  addAdmin,
  createBot,
  logIn,
  logInWithDiscord,
  OWNER,
  register,
  request,
  resetState,
  VIEWER,
} from "./helpers";

type User = { id: string; role: string };

let ownerToken: string;

async function users(token = ownerToken) {
  const response = await request("/users", { token });

  return (await response.json()) as User[];
}

async function roles(token = ownerToken) {
  return (await users(token)).map(({ id, role }) => ({ id, role }));
}

function changeRole(id: string, role: string, token = ownerToken) {
  return request(`/users/${id}/role`, { method: "PUT", token, body: { role } });
}

beforeEach(async () => {
  await resetState();
  ownerToken = await register();
  await createBot();
});

describe("admins", () => {
  it("lists the owner first", async () => {
    await addAdmin(ownerToken, ADMIN);

    expect((await users()).map(({ id, role }) => ({ id, role }))).toEqual([
      { id: OWNER.id, role: "OWNER" },
      { id: ADMIN.id, role: "ADMIN" },
    ]);
  });

  it("lets an added admin log in", async () => {
    const response = await addAdmin(ownerToken, ADMIN);

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      id: ADMIN.id,
      username: ADMIN.username,
      displayName: ADMIN.global_name,
      role: "ADMIN",
    });
    expect((await logInWithDiscord(ADMIN)).status).toBe(200);
  });

  it("refuses an account that can already log in", async () => {
    await addAdmin(ownerToken, ADMIN);

    expect((await addAdmin(ownerToken, ADMIN)).status).toBe(409);
  });

  it("refuses a bot account", async () => {
    const response = await addAdmin(ownerToken, { ...ADMIN, bot: true });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: "A bot cannot be an admin" });
  });

  it("refuses an invalid Discord ID", async () => {
    const response = await request("/users", {
      method: "POST",
      token: ownerToken,
      body: { id: "not-an-id" },
    });

    expect(response.status).toBe(400);
  });

  it("lets only the owner manage the admins", async () => {
    await addAdmin(ownerToken, ADMIN);
    const adminToken = await logIn(ADMIN);

    expect((await users(adminToken)).length).toBe(2);
    expect((await addAdmin(adminToken, { ...ADMIN, id: "333333333333333333" })).status).toBe(403);
    expect(
      (await request(`/users/${OWNER.id}/ownership`, { method: "POST", token: adminToken })).status,
    ).toBe(403);
  });

  it("ends the session of a removed admin", async () => {
    await addAdmin(ownerToken, ADMIN);
    const adminToken = await logIn(ADMIN);

    const response = await request(`/users/${ADMIN.id}`, { method: "DELETE", token: ownerToken });

    expect(response.status).toBe(204);
    expect((await request("/auth/me", { token: adminToken })).status).toBe(401);
    expect((await logInWithDiscord(ADMIN)).status).toBe(403);
  });

  it("keeps the owner", async () => {
    const response = await request(`/users/${OWNER.id}`, { method: "DELETE", token: ownerToken });

    expect(response.status).toBe(400);
    expect(await prisma.user.count()).toBe(1);
  });
});

describe("viewers", () => {
  it("adds a viewer who can log in and only look", async () => {
    const response = await addAdmin(ownerToken, VIEWER, "VIEWER");

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ id: VIEWER.id, role: "VIEWER" });

    const viewerToken = await logIn(VIEWER);
    expect((await request("/auth/me", { token: viewerToken })).status).toBe(200);
    expect((await request("/clusters", { token: viewerToken })).status).toBe(200);

    const refused = await request("/clusters/start", { method: "POST", token: viewerToken });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ message: "Viewers can't make changes" });
  });

  it("lists the owner, then the admins, then the viewers", async () => {
    await addAdmin(ownerToken, VIEWER, "VIEWER");
    await addAdmin(ownerToken, ADMIN);

    expect(await roles()).toEqual([
      { id: OWNER.id, role: "OWNER" },
      { id: ADMIN.id, role: "ADMIN" },
      { id: VIEWER.id, role: "VIEWER" },
    ]);
  });

  it("switches a member between admin and viewer", async () => {
    await addAdmin(ownerToken, VIEWER, "VIEWER");
    const viewerToken = await logIn(VIEWER);

    const promoted = await changeRole(VIEWER.id, "ADMIN");

    expect(promoted.status).toBe(200);
    expect(await promoted.json()).toMatchObject({ id: VIEWER.id, role: "ADMIN" });
    expect((await request("/clusters/start", { method: "POST", token: viewerToken })).status).toBe(
      200,
    );

    expect((await changeRole(VIEWER.id, "VIEWER")).status).toBe(200);
    expect((await request("/clusters/start", { method: "POST", token: viewerToken })).status).toBe(
      403,
    );
  });

  it("keeps the role of the owner", async () => {
    const response = await changeRole(OWNER.id, "VIEWER");

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      message: "The owner keeps their role, hand the instance over instead",
    });
    expect(await roles()).toEqual([{ id: OWNER.id, role: "OWNER" }]);
  });

  it("refuses a role that is not admin or viewer", async () => {
    await addAdmin(ownerToken, ADMIN);

    expect((await changeRole(ADMIN.id, "OWNER")).status).toBe(400);
    expect((await addAdmin(ownerToken, VIEWER, "OWNER")).status).toBe(400);
  });

  it("reports an unknown member", async () => {
    expect((await changeRole(VIEWER.id, "ADMIN")).status).toBe(404);
  });

  it("lets only the owner change a role", async () => {
    await addAdmin(ownerToken, ADMIN);
    await addAdmin(ownerToken, VIEWER, "VIEWER");

    expect((await changeRole(VIEWER.id, "ADMIN", await logIn(ADMIN))).status).toBe(403);
    expect((await changeRole(VIEWER.id, "ADMIN", await logIn(VIEWER))).status).toBe(403);
  });

  it("removes a viewer", async () => {
    await addAdmin(ownerToken, VIEWER, "VIEWER");

    expect(
      (await request(`/users/${VIEWER.id}`, { method: "DELETE", token: ownerToken })).status,
    ).toBe(204);
    expect((await logInWithDiscord(VIEWER)).status).toBe(403);
  });
});

describe("ownership", () => {
  it("keeps a single owner when two transfers run at the same time", async () => {
    const other = { ...ADMIN, id: "333333333333333333", username: "other" };
    await addAdmin(ownerToken, ADMIN);
    await addAdmin(ownerToken, other);

    const statuses = await Promise.all(
      [ADMIN, other].map(async ({ id }) => {
        const response = await request(`/users/${id}/ownership`, {
          method: "POST",
          token: ownerToken,
        });

        return response.status;
      }),
    );

    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
    expect(await prisma.user.count({ where: { role: "OWNER" } })).toBe(1);
  });

  it("lets the database refuse a second owner", async () => {
    await expect(
      prisma.user.create({ data: { id: ADMIN.id, username: ADMIN.username, role: "OWNER" } }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("makes the admin the owner and the owner an admin", async () => {
    await addAdmin(ownerToken, ADMIN);

    const response = await request(`/users/${ADMIN.id}/ownership`, {
      method: "POST",
      token: ownerToken,
    });

    expect(response.status).toBe(200);
    expect(((await response.json()) as User[]).map(({ id, role }) => ({ id, role }))).toEqual([
      { id: ADMIN.id, role: "OWNER" },
      { id: OWNER.id, role: "ADMIN" },
    ]);
    expect((await addAdmin(ownerToken, { ...ADMIN, id: "333333333333333333" })).status).toBe(403);
  });

  it("refuses to hand the instance over to a viewer", async () => {
    await addAdmin(ownerToken, VIEWER, "VIEWER");

    const response = await request(`/users/${VIEWER.id}/ownership`, {
      method: "POST",
      token: ownerToken,
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      message: "Make this viewer an admin before handing the instance over",
    });
    expect(await roles()).toEqual([
      { id: OWNER.id, role: "OWNER" },
      { id: VIEWER.id, role: "VIEWER" },
    ]);
  });

  it("refuses an admin made a viewer while the instance is being handed over", async () => {
    await addAdmin(ownerToken, VIEWER, "VIEWER");
    const findById = UserRepository.findById.bind(UserRepository);
    vi.spyOn(UserRepository, "findById").mockImplementation(async (id) => {
      const user = await findById(id);

      return id === VIEWER.id && user !== null ? { ...user, role: "ADMIN" } : user;
    });

    const response = await request(`/users/${VIEWER.id}/ownership`, {
      method: "POST",
      token: ownerToken,
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ message: "This member is no longer an admin" });
    vi.mocked(UserRepository.findById).mockRestore();
    expect(await roles()).toEqual([
      { id: OWNER.id, role: "OWNER" },
      { id: VIEWER.id, role: "VIEWER" },
    ]);
  });

  it("reports an unknown user", async () => {
    const response = await request("/users/333333333333333333/ownership", {
      method: "POST",
      token: ownerToken,
    });

    expect(response.status).toBe(404);
  });
});

describe("Discord team", () => {
  const DEVELOPER = { ...ADMIN, id: "333333333333333333", username: "developer" };

  function teamOf(...users: (typeof ADMIN)[]) {
    teamWithRoles(...users.map((user) => [user, "developer"] as const));
  }

  function teamWithRoles(...members: (readonly [typeof ADMIN, string])[]) {
    vi.spyOn(DiscordService, "getTeamMembers").mockResolvedValue(
      members.map(([user, role]) => ({ user, membership_state: 2, role })),
    );
  }

  function addTeam(token = ownerToken) {
    return request("/users/discord-team", { method: "POST", token });
  }

  it("adds the team members who cannot log in yet and keeps the others", async () => {
    const outsider = { ...ADMIN, id: "444444444444444444", username: "outsider" };
    await addAdmin(ownerToken, outsider);
    teamOf(OWNER, ADMIN, DEVELOPER);

    const response = await addTeam();

    expect(response.status).toBe(200);
    expect(((await response.json()) as User[]).map(({ id }) => id).sort()).toEqual([
      ADMIN.id,
      DEVELOPER.id,
    ]);
    expect((await users()).map(({ id, role }) => ({ id, role }))).toEqual([
      { id: OWNER.id, role: "OWNER" },
      { id: outsider.id, role: "ADMIN" },
      { id: ADMIN.id, role: "ADMIN" },
      { id: DEVELOPER.id, role: "ADMIN" },
    ]);
    expect((await logInWithDiscord(DEVELOPER)).status).toBe(200);
  });

  it("adds the read-only members as viewers", async () => {
    teamWithRoles([ADMIN, "admin"], [VIEWER, "read_only"]);

    const response = await addTeam();

    expect(response.status).toBe(200);
    expect(await roles()).toEqual([
      { id: OWNER.id, role: "OWNER" },
      { id: ADMIN.id, role: "ADMIN" },
      { id: VIEWER.id, role: "VIEWER" },
    ]);
  });

  it("never changes the role of a member who can already log in", async () => {
    await addAdmin(ownerToken, ADMIN);
    await addAdmin(ownerToken, VIEWER, "VIEWER");
    teamWithRoles([ADMIN, "read_only"], [VIEWER, "admin"]);

    const response = await addTeam();

    expect(await response.json()).toEqual([]);
    expect(await roles()).toEqual([
      { id: OWNER.id, role: "OWNER" },
      { id: ADMIN.id, role: "ADMIN" },
      { id: VIEWER.id, role: "VIEWER" },
    ]);
  });

  it("adds nobody twice", async () => {
    teamOf(ADMIN);
    await addTeam();

    const response = await addTeam();

    expect(await response.json()).toEqual([]);
    expect(await prisma.user.count()).toBe(2);
  });

  it("explains that the bot has no team", async () => {
    vi.spyOn(DiscordService, "getTeamMembers").mockResolvedValue(null);

    const response = await addTeam();

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ message: "The bot does not belong to a Discord team" });
  });

  it("lets only the owner add the team", async () => {
    await addAdmin(ownerToken, ADMIN);
    teamOf(DEVELOPER);

    expect((await addTeam(await logIn(ADMIN))).status).toBe(403);
  });
});
