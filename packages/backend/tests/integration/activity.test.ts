import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import prisma from "#lib/database";
import { ACTIVITY_EXTENSION } from "#middlewares/activity.middleware";
import { ACTIVITIES } from "#schemas/activity.schema";
import ClusterService from "#services/cluster.service";
import DiscordService from "#services/discord.service";
import DockerService from "#services/docker.service";

import app from "../../src/app";
import {
  ADMIN,
  addAdmin,
  BOT_ID,
  createBot,
  logIn,
  logInWithDiscord,
  OWNER,
  register,
  request,
  resetState,
  VIEWER,
} from "./helpers";

type Entry = {
  id: string;
  action: string;
  group: string;
  actor: { kind: string; id: string | null; name: string };
  target: { id: string; name: string | null } | null;
  details: Record<string, unknown>;
  summary: string;
};
type Page = { entries: Entry[]; nextCursor: string | null };
type Operation = { security?: Record<string, unknown>[]; [ACTIVITY_EXTENSION]?: string[] };

let token: string;

async function activity(query = "") {
  const response = await request(`/activity${query}`, { token });

  return (await response.json()) as Page;
}

async function seed(count: number, data: { actorKind?: "USER" | "CI"; action?: string } = {}) {
  const start = Date.parse("2026-12-01T00:00:00.000Z");

  await prisma.activity.createMany({
    data: Array.from({ length: count }, (_, index) => ({
      at: new Date(start + index * 60_000),
      actorKind: data.actorKind ?? "CI",
      actorName: "CI",
      action: data.action ?? "ci.deploy",
      details: { image: `bot:${index}` },
    })),
  });
}

afterAll(async () => {
  await resetState();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetState();
  token = await register();
  await createBot();
});

describe("mapping", () => {
  it("records an action for every route that changes something", async () => {
    const response = await app.request("/openapi.json");
    const { paths } = (await response.json()) as {
      paths: Record<string, Record<string, Operation>>;
    };
    const operations = Object.entries(paths).flatMap(([path, methods]) =>
      Object.entries(methods)
        .filter(([method]) => method !== "get")
        .map(([method, operation]) => ({ route: `${method.toUpperCase()} ${path}`, operation })),
    );
    const behindUserAuth = operations.filter(({ operation }) =>
      operation.security?.some((scheme) => "bearerAuth" in scheme),
    );

    expect(behindUserAuth.length).toBeGreaterThan(15);
    for (const { route, operation } of operations) {
      const actions = operation[ACTIVITY_EXTENSION];
      if (behindUserAuth.some((candidate) => candidate.route === route)) {
        expect(actions, route).toBeDefined();
      }
      for (const action of actions ?? []) {
        expect(Object.keys(ACTIVITIES), route).toContain(action);
      }
    }
  });

  it("also records the deploy webhook and the Discord logins", async () => {
    const response = await app.request("/openapi.json");
    const { paths } = (await response.json()) as {
      paths: Record<string, Record<string, Operation>>;
    };

    expect(paths["/api/webhooks/deploy"].post[ACTIVITY_EXTENSION]).toEqual(["ci.deploy"]);
    expect(paths["/api/auth/discord"].post[ACTIVITY_EXTENSION]).toEqual(["auth.login"]);
    expect(paths["/api/users/{id}/role"].put[ACTIVITY_EXTENSION]).toEqual(["user.role"]);
  });
});

describe("recording", () => {
  it("records the login of the owner", async () => {
    const { entries } = await activity();

    expect(entries).toMatchObject([
      {
        action: "auth.login",
        group: "sign-ins",
        actor: { kind: "USER", id: OWNER.id, name: OWNER.global_name },
        summary: "signed in",
      },
    ]);
  });

  it("records who did a change, the newest first", async () => {
    await addAdmin(token, ADMIN);
    const adminToken = ((await (await logInWithDiscord(ADMIN)).json()) as { token: string }).token;
    await request("/bot/environment", {
      method: "PUT",
      token: adminToken,
      body: { variables: [{ key: "SENTRY_DSN", value: "https://key@sentry.io/1" }] },
    });

    const { entries } = await activity();

    expect(entries.map(({ actor, action, summary }) => [actor.name, action, summary])).toEqual([
      ["Admin", "bot.environment", "changed the environment: added SENTRY_DSN"],
      ["Admin", "auth.login", "signed in"],
      ["Owner", "user.add", "added Admin to the team as an admin"],
      ["Owner", "auth.login", "signed in"],
    ]);
  });

  it("keeps the name of a member who was removed", async () => {
    await addAdmin(token, ADMIN);
    await request(`/users/${ADMIN.id}`, { method: "DELETE", token });

    const { entries } = await activity("?group=team");

    expect(entries.map(({ target, summary }) => [target, summary])).toEqual([
      [{ id: ADMIN.id, name: "Admin" }, "removed Admin from the team"],
      [{ id: ADMIN.id, name: "Admin" }, "added Admin to the team as an admin"],
    ]);
  });

  it("records the role given to a member and its changes, readable by a viewer", async () => {
    await addAdmin(token, VIEWER, "VIEWER");
    await request("/bot/environment", {
      method: "PUT",
      token,
      body: { variables: [{ key: "SENTRY_DSN", value: "https://hidden@sentry.io/1" }] },
    });
    const viewerToken = await logIn(VIEWER);
    const refused = await request("/bot/environment", {
      method: "PUT",
      token: viewerToken,
      body: { variables: [] },
    });
    await request(`/users/${VIEWER.id}/role`, { method: "PUT", token, body: { role: "ADMIN" } });

    const response = await request("/activity", { token: viewerToken });
    const { entries } = (await response.json()) as Page;

    expect(refused.status).toBe(403);
    expect(response.status).toBe(200);
    expect(JSON.stringify(entries)).not.toContain("hidden@sentry.io");
    expect(
      entries.map(({ actor, action, details, summary }) => [actor.name, action, details, summary]),
    ).toEqual([
      [
        "Owner",
        "user.role",
        { from: "VIEWER", to: "ADMIN" },
        "made Viewer an admin instead of a viewer",
      ],
      ["Viewer", "auth.login", {}, "signed in"],
      [
        "Owner",
        "bot.environment",
        { added: ["SENTRY_DSN"], changed: [], removed: [] },
        "changed the environment: added SENTRY_DSN",
      ],
      ["Owner", "user.add", { role: "VIEWER" }, "added Viewer to the team as a viewer"],
      ["Owner", "auth.login", {}, "signed in"],
    ]);
  });

  it("records nothing when the change fails", async () => {
    const response = await request(`/users/${OWNER.id}`, { method: "DELETE", token });

    expect(response.status).toBe(400);
    expect((await activity("?group=team")).entries).toEqual([]);
  });

  it("keeps the log when the bot is removed", async () => {
    await request("/bot/webhook/token", { method: "POST", token });
    await request("/bot", { method: "DELETE", token });

    expect((await activity("?group=settings")).entries.map(({ action }) => action)).toEqual([
      "bot.remove",
      "webhook.token",
    ]);
  });

  it("never stores a secret", async () => {
    vi.spyOn(DiscordService, "getGatewayBot").mockResolvedValue({ shards: 1 });
    vi.spyOn(DockerService, "ensureImage").mockResolvedValue(undefined);
    const secrets = [
      "MTIz.new-discord-bot-token",
      "registry-password",
      "variable-secret-value",
      "a-secret_Webhook-token",
    ];

    await request("/bot", { method: "PUT", token, body: { token: secrets[0] } });
    await request("/bot/container-image", {
      method: "POST",
      token,
      body: { url: "registry.example.com/bot:2", username: "ci", password: secrets[1] },
    });
    await request("/bot/environment", {
      method: "PUT",
      token,
      body: { variables: [{ key: "API_KEY", value: secrets[2] }] },
    });
    await request("/alerts/webhook", {
      method: "PUT",
      token,
      body: {
        url: `https://discord.com/api/webhooks/1234567890123456789/${secrets[3]}`,
        enabled: true,
        content: "",
        kinds: ["STOPPED"],
        notifyResolved: false,
      },
    });
    const webhook = await request("/bot/webhook/token", { method: "POST", token });
    secrets.push(((await webhook.json()) as { token: string }).token);

    const rows = await prisma.activity.findMany();
    const stored = JSON.stringify(rows);

    expect(rows.map(({ action }) => action).toSorted()).toEqual([
      "alerts.webhook.update",
      "auth.login",
      "bot.environment",
      "bot.image",
      "bot.token",
      "webhook.token",
    ]);
    expect(stored).toContain("registry.example.com/bot:2");
    expect(stored).toContain("API_KEY");
    for (const secret of secrets) {
      expect(stored).not.toContain(secret);
    }
  });

  it("keeps the healthcheck command and the proxy token out of the log", async () => {
    vi.spyOn(DockerService, "imageHealthcheck").mockResolvedValue(null);
    await prisma.containerImage.create({
      data: { botId: BOT_ID, serverName: "registry.example.com", image: "hallmaster/bot" },
    });
    const command = "curl -fsS http://localhost:3000/health?key=command-secret";

    await request("/bot/healthcheck", {
      method: "PUT",
      token,
      body: { command, startPeriodSeconds: 60, readyDelaySeconds: null, readyTimeoutSeconds: null },
    });
    await request("/bot/healthcheck", {
      method: "PUT",
      token,
      body: { command, startPeriodSeconds: 90, readyDelaySeconds: null, readyTimeoutSeconds: null },
    });
    await request("/deployments/settings", { method: "PUT", token, body: { autoRollback: true } });
    await request("/status-page", { method: "PUT", token, body: { enabled: true } });
    await request("/proxy", { method: "PUT", token, body: { enabled: false, globalLimit: 40 } });

    const proxy = await prisma.proxySettings.findFirstOrThrow();
    const stored = JSON.stringify(await prisma.activity.findMany());
    await prisma.proxySettings.deleteMany();

    expect(stored).not.toContain("command-secret");
    expect(stored).not.toContain(proxy.adminToken);
    expect(
      (await activity("?group=settings")).entries.map(({ action, summary }) => [action, summary]),
    ).toEqual([
      ["proxy.update", "turned off the Discord API proxy"],
      ["status-page.update", "turned on the status page"],
      ["bot.healthcheck", "updated the healthcheck timing"],
      ["bot.healthcheck", "changed the healthcheck command"],
    ]);
    expect((await activity("?group=deploys")).entries).toMatchObject([
      { action: "deployments.settings", summary: "turned on automatic rollback" },
    ]);
  });

  it("records the deploy webhook as the CI", async () => {
    vi.spyOn(DockerService, "pullImage").mockResolvedValue(undefined);
    vi.spyOn(ClusterService, "redeploy").mockResolvedValue({
      clusters: [],
      deployed: {
        botId: BOT_ID,
        serverName: "registry.example.com",
        image: "hallmaster/bot",
        tag: "3f2c1a9",
      },
      finished: Promise.resolve({ failure: null }),
    });
    await prisma.containerImage.create({
      data: { botId: BOT_ID, serverName: "registry.example.com", image: "hallmaster/bot" },
    });
    const webhook = await request("/bot/webhook/token", { method: "POST", token });
    const { token: webhookToken } = (await webhook.json()) as { token: string };

    const response = await request("/webhooks/deploy", {
      method: "POST",
      token: webhookToken,
      body: { tag: "3f2c1a9" },
    });

    expect(response.status).toBe(202);
    expect((await activity("?actor=CI")).entries).toMatchObject([
      {
        action: "ci.deploy",
        group: "deploys",
        actor: { kind: "CI", id: null, name: "CI" },
        details: { image: "registry.example.com/hallmaster/bot:3f2c1a9" },
        summary: "deployed bot:3f2c1a9",
      },
    ]);
  });
});

describe("listing", () => {
  it("needs a session", async () => {
    expect((await request("/activity")).status).toBe(401);
    expect((await request("/activity/actors")).status).toBe(401);
  });

  it("pages through the entries with a cursor", async () => {
    await seed(5);

    const first = await activity("?actor=CI&limit=2");
    const second = await activity(`?actor=CI&limit=2&cursor=${first.nextCursor}`);
    const last = await activity(`?actor=CI&limit=2&cursor=${second.nextCursor}`);

    expect(
      [first, second, last].map(({ entries }) => entries.map(({ details }) => details.image)),
    ).toEqual([["bot:4", "bot:3"], ["bot:2", "bot:1"], ["bot:0"]]);
    expect(last.nextCursor).toBeNull();
  });

  it("filters by member and by group", async () => {
    await seed(2);
    await addAdmin(token, ADMIN);

    expect((await activity(`?actor=${OWNER.id}`)).entries.map(({ action }) => action)).toEqual([
      "user.add",
      "auth.login",
    ]);
    expect((await activity("?group=deploys")).entries).toHaveLength(2);
    expect((await activity("?group=sign-ins")).entries.map(({ action }) => action)).toEqual([
      "auth.login",
    ]);
    expect((await activity(`?actor=${OWNER.id}&group=deploys`)).entries).toEqual([]);
  });

  it("refuses an unknown filter", async () => {
    expect((await request("/activity?group=nope", { token })).status).toBe(400);
    expect((await request("/activity?actor=someone", { token })).status).toBe(400);
  });

  it("lists everyone found in the log, removed members included", async () => {
    await seed(1);
    await addAdmin(token, ADMIN);
    await logInWithDiscord(ADMIN);
    await request(`/users/${ADMIN.id}`, { method: "DELETE", token });

    const response = await request("/activity/actors", { token });

    expect(await response.json()).toEqual([
      { kind: "USER", id: OWNER.id, name: "Owner", avatarUrl: null },
      { kind: "USER", id: ADMIN.id, name: "Admin", avatarUrl: null },
      { kind: "CI", id: null, name: "CI", avatarUrl: null },
    ]);
  });
});
