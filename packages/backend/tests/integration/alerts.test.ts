import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AlertService from "#services/alert.service";
import DiscordService from "#services/discord.service";

import {
  createBot,
  register,
  removeContainerOutsideHallMaster,
  request,
  resetState,
  settled,
  stopContainerOutsideHallMaster,
} from "./helpers";

type Alert = { clusterId: number | null; kind: string; message: string; resolvedAt: string | null };

let token: string;
let unwatch: () => void;

async function call(path: string, init: { method?: string; body?: unknown } = {}) {
  const response = await request(path, { ...init, token });
  const body = (await response.json()) as unknown;
  await settled();

  return { status: response.status, body };
}

function settle() {
  return new Promise((resolve) => setTimeout(resolve, 1_500));
}

async function alerts(query = "") {
  const { body } = await call(`/alerts${query}`);

  return (body as Alert[]).map(({ clusterId, kind, message, resolvedAt }) => ({
    clusterId,
    kind,
    message,
    active: resolvedAt === null,
  }));
}

beforeAll(() => {
  unwatch = AlertService.watch();
});

afterAll(async () => {
  unwatch();
  await resetState();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetState();
  token = await register();
  await createBot();

  await call("/bot/container-image", { method: "POST", body: { url: "nginx:alpine" } });
  const { status } = await call("/clusters", {
    method: "PUT",
    body: [{ shardIds: [0] }, { shardIds: [1] }],
  });
  expect(status).toBe(202);

  await settle();
});

describe("alerts", () => {
  it("raises an alert with the last logs when a cluster stops outside HallMaster and resolves it once started", async () => {
    await stopContainerOutsideHallMaster(1);

    await expect
      .poll(() => alerts("?active=true"), { timeout: 10_000 })
      .toEqual([{ clusterId: 1, kind: "STOPPED", message: "Exited with code 0", active: true }]);

    const [{ id, hasLogs }] = (await call("/alerts")).body as { id: string; hasLogs: boolean }[];
    const logs = await call(`/alerts/${id}/logs`);

    expect(hasLogs).toBe(true);
    expect(logs.status).toBe(200);
    expect((logs.body as { content: string }[]).map(({ content }) => content).join("\n")).toContain(
      "start worker process",
    );
    expect((await call(`/alerts/${randomUUID()}/logs`)).status).toBe(404);

    await call("/clusters/1/start", { method: "POST" });

    await expect
      .poll(() => alerts(), { timeout: 10_000 })
      .toEqual([{ clusterId: 1, kind: "STOPPED", message: "Exited with code 0", active: false }]);
  });

  it("raises an alert when a cluster container is removed outside HallMaster and resolves it once recreated", async () => {
    const removed = {
      clusterId: 0,
      kind: "STOPPED",
      message: "Container removed outside HallMaster",
    };

    await removeContainerOutsideHallMaster(0);

    await expect
      .poll(() => alerts("?active=true"), { timeout: 10_000 })
      .toEqual([{ ...removed, active: true }]);

    await call("/clusters/0/start", { method: "POST" });

    await expect.poll(() => alerts(), { timeout: 10_000 }).toEqual([{ ...removed, active: false }]);
  });

  it("stays quiet while HallMaster stops, restarts and recreates the clusters", async () => {
    await call("/clusters/0/stop", { method: "POST" });
    await call("/clusters/1/restart", { method: "POST" });
    await call("/clusters", { method: "PUT", body: [{ id: 0, shardIds: [0, 1] }] });
    await settle();
    await AlertService.reconcile();

    expect(await alerts()).toEqual([]);
  });

  it("filters the resolved alerts out", async () => {
    await stopContainerOutsideHallMaster(0);
    await expect.poll(() => alerts("?active=true"), { timeout: 10_000 }).toHaveLength(1);

    await call("/clusters/0/start", { method: "POST" });

    await expect.poll(() => alerts("?active=true"), { timeout: 10_000 }).toEqual([]);
    expect(await alerts("?active=false")).toHaveLength(1);
  });

  it("refuses a visitor without a session", async () => {
    const response = await request("/alerts");

    expect(response.status).toBe(401);
  });

  it("posts the alerts to the Discord webhook", async () => {
    const execute = vi
      .spyOn(DiscordService, "executeWebhook")
      .mockResolvedValue({ status: "SENT" });
    await call("/alerts/webhook", {
      method: "PUT",
      body: {
        url: "https://discord.com/api/webhooks/1234567890123456789/token",
        enabled: true,
        content: "<@111111111111111111>",
        kinds: ["STOPPED"],
        notifyResolved: true,
      },
    });
    const titles = () => execute.mock.calls.map(([, message]) => message.embeds[0].title);

    await stopContainerOutsideHallMaster(1);
    await expect.poll(titles, { timeout: 10_000 }).toEqual(["Cluster 01 is down"]);
    expect(execute.mock.calls[0][1]).toMatchObject({ content: "<@111111111111111111>" });

    await call("/clusters/1/start", { method: "POST" });
    await expect
      .poll(titles, { timeout: 10_000 })
      .toEqual(["Cluster 01 is down", "Cluster 01: down alert resolved"]);
  });
});

describe("shards recommended by Discord", () => {
  const behind = (message: string, active: boolean) => ({
    clusterId: null,
    kind: "MORE_SHARDS_RECOMMENDED",
    message,
    active,
  });

  it("raises an alert about the bot until the layout runs the recommended shards", async () => {
    const gateway = vi.spyOn(DiscordService, "getGatewayBot").mockResolvedValue({ shards: 4 });

    expect(await call("/bot/recommended-shards")).toEqual({ status: 200, body: { shards: 4 } });
    expect(await call("/bot/recommended-shards")).toEqual({ status: 200, body: { shards: 4 } });
    expect(gateway).toHaveBeenCalledOnce();
    await expect
      .poll(() => alerts("?active=true"))
      .toEqual([behind("Discord recommends 4 shards, the bot runs 2", true)]);

    const { status } = await call("/clusters", {
      method: "PUT",
      body: [
        { id: 0, shardIds: [0, 1] },
        { id: 1, shardIds: [2, 3] },
      ],
    });

    expect(status).toBe(202);
    await expect
      .poll(() => alerts())
      .toEqual([behind("Discord recommends 4 shards, the bot runs 2", false)]);
  });

  it("updates the alert with the recommendation read for a new token", async () => {
    const gateway = vi.spyOn(DiscordService, "getGatewayBot").mockResolvedValue({ shards: 4 });
    await call("/bot/recommended-shards");
    await expect.poll(() => alerts()).toHaveLength(1);

    gateway.mockResolvedValue({ shards: 6 });
    await call("/bot", { method: "PUT", body: { token: "integration.token" } });

    expect(await call("/bot/recommended-shards")).toEqual({ status: 200, body: { shards: 6 } });
    await expect
      .poll(() => alerts())
      .toEqual([behind("Discord recommends 6 shards, the bot runs 2", true)]);
  });

  it("raises nothing when Discord recommends fewer shards than the bot runs", async () => {
    vi.spyOn(DiscordService, "getGatewayBot").mockResolvedValue({ shards: 1 });

    expect(await call("/bot/recommended-shards")).toEqual({ status: 200, body: { shards: 1 } });
    await settle();
    expect(await alerts()).toEqual([]);
  });
});
