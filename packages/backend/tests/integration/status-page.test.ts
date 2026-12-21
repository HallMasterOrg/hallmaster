import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { FailedDependancyException } from "#exceptions/http-exceptions";
import prisma from "#lib/database";
import AlertRepository from "#repositories/alert.repository";
import DiscordStatusService from "#services/discord-status.service";
import DiscordService from "#services/discord.service";

import app from "../../src/app";
import { BOT_ID, createBot, register, request, resetState } from "./helpers";

let token: string;

async function call(path: string, init: { method?: string; body?: unknown; token?: string } = {}) {
  const response = await request(path, init);

  return { status: response.status, body: (await response.json()) as unknown };
}

function saveSettings(body: Record<string, unknown>) {
  return call("/status-page", { method: "PUT", token, body });
}

async function createCluster(id: number, shardIds: number[]) {
  await prisma.cluster.create({
    data: {
      id,
      botId: BOT_ID,
      containerId: `missing-container-${id}`,
      desiredStatus: "RUNNING",
      shardIds,
    },
  });
}

afterAll(async () => {
  await resetState();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.spyOn(DiscordService, "getBotProfile").mockRejectedValue(
    new FailedDependancyException({ message: "Discord API is unreachable or timed out" }),
  );
  vi.spyOn(DiscordStatusService, "getPlatformStatus").mockRejectedValue(new Error("offline"));
  await resetState();
  token = await register();
  await createBot();
  await saveSettings({ enabled: false });
});

describe("status page settings", () => {
  it.each([
    ["GET", undefined],
    ["PUT", { enabled: true }],
  ])("refuses %s without a session", async (method, body) => {
    const response = await call("/status-page", { method, body });

    expect(response.status).toBe(401);
  });

  it("is off by default", async () => {
    await prisma.statusPage.deleteMany();

    expect(await call("/status-page", { token })).toEqual({
      status: 200,
      body: { enabled: false, name: null, description: null },
    });
  });

  it("saves the settings and trims the texts", async () => {
    const saved = await saveSettings({
      enabled: true,
      name: "  Hall Bot ",
      description: "Music for your server",
    });

    expect(saved).toEqual({
      status: 200,
      body: { enabled: true, name: "Hall Bot", description: "Music for your server" },
    });
    expect(await call("/status-page", { token })).toEqual(saved);
  });

  it.each([
    ["a name that is too long", { enabled: true, name: "a".repeat(65) }],
    ["settings that do not say whether the page is on", { name: "Hall Bot" }],
  ])("refuses %s", async (_, body) => {
    const response = await saveSettings(body);

    expect(response.status).toBe(400);
  });
});

describe("public status", () => {
  it("is not found while the page is off, like any unknown route", async () => {
    const disabled = await call("/public/status");
    const unknown = await call("/public/unknown");

    expect(disabled).toEqual({ status: 404, body: { message: "Route not found" } });
    expect(disabled).toEqual(unknown);
  });

  it("is not found without a bot", async () => {
    await saveSettings({ enabled: true });
    await prisma.bot.deleteMany();

    expect((await call("/public/status")).status).toBe(404);
  });

  it("is readable without a session once turned on", async () => {
    await createCluster(0, [0, 1]);
    await AlertRepository.create({
      botId: BOT_ID,
      clusterId: 0,
      kind: "STOPPED",
      message: "Exited in /srv/hidden-path",
      startedAt: new Date(Date.now() - 60_000),
    });
    await prisma.cluster.update({
      where: { botId_id: { botId: BOT_ID, id: 0 } },
      data: { shardIds: [0] },
    });
    await saveSettings({ enabled: true, name: "Hall Bot" });

    const { status, body } = await call("/public/status");

    expect(status).toBe(200);
    expect(body).toEqual({
      name: "Hall Bot",
      description: null,
      avatarUrl: null,
      state: "MAJOR_OUTAGE",
      totalShards: 0,
      updatedAt: expect.any(String),
      uptime: null,
      days: expect.any(Array),
      clusters: [{ id: 0, shardIds: [0], state: "OUTAGE", since: expect.any(String) }],
      incidents: [
        {
          id: expect.any(String),
          kind: "STOPPED",
          shardIds: [0, 1],
          title: "Shards 0–1 are offline",
          startedAt: expect.any(String),
          resolvedAt: null,
        },
      ],
      discord: null,
    });
    expect(JSON.stringify(body)).not.toMatch(/missing-container|hidden-path|message|containerId/);
  });

  it("leaves out the alerts about the whole bot", async () => {
    await createCluster(0, [0, 1]);
    await AlertRepository.create({
      botId: BOT_ID,
      clusterId: null,
      kind: "MORE_SHARDS_RECOMMENDED",
      message: "Discord recommends 4 shards",
      startedAt: new Date(Date.now() - 60_000),
    });
    await saveSettings({ enabled: true });

    const { status, body } = await call("/public/status");

    expect(status).toBe(200);
    expect(body).toMatchObject({ incidents: [] });
    expect(await prisma.alert.findFirstOrThrow()).toMatchObject({ clusterId: null, shardIds: [] });
  });

  it("passes on the state of Discord", async () => {
    const discord = {
      components: [{ name: "Gateway" as const, state: "PARTIAL_OUTAGE" as const }],
      incidents: [
        {
          id: "abc123",
          name: "Gateway connection issues",
          impact: "major" as const,
          url: "https://discordstatus.com/incidents/abc123",
          startedAt: new Date().toISOString(),
        },
      ],
    };
    vi.mocked(DiscordStatusService.getPlatformStatus).mockResolvedValue(discord);
    await saveSettings({ enabled: true });

    expect((await call("/public/status")).body).toMatchObject({ discord });
  });

  it("is computed at most every 30 seconds", async () => {
    await saveSettings({ enabled: true });
    const first = await call("/public/status");

    await createCluster(0, [0]);
    const cached = await call("/public/status");

    expect(cached).toEqual(first);
    expect(cached.body).toMatchObject({ clusters: [] });
  });

  it("is computed again once the settings change", async () => {
    await saveSettings({ enabled: true });
    await call("/public/status");

    await createCluster(0, [0]);
    await saveSettings({ enabled: true, name: "Renamed" });

    expect((await call("/public/status")).body).toMatchObject({
      name: "Renamed",
      clusters: [{ id: 0 }],
    });
  });

  it("is documented apart from the onboarding status", async () => {
    const response = await app.request("/openapi.json");
    const { paths } = (await response.json()) as {
      paths: Record<string, { get?: { security?: unknown } }>;
    };

    expect(paths["/api/public/status"]?.get).toBeDefined();
    expect(paths["/api/public/status"]?.get?.security).toBeUndefined();
    expect(paths["/api/status"]?.get).toBeDefined();
  });
});
