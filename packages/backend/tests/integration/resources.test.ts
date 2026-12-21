import { afterAll, beforeEach, describe, expect, it } from "vitest";

import prisma from "#lib/database";
import socket from "#lib/docker";

import {
  ADMIN,
  addAdmin,
  BOT_ID,
  containerId,
  containerState,
  createBot,
  inspectContainer,
  logIn,
  previousContainerState,
  register,
  request,
  resetState,
  settled,
  VIEWER,
} from "./helpers";

const MB = 1024 * 1024;
const DAY = 86_400_000;

let token: string;

async function call(path: string, init: { method?: string; body?: unknown } = {}) {
  const response = await request(path, { ...init, token });
  const body = (await response.json()) as unknown;
  await settled();

  return { status: response.status, body };
}

function putResources(body: unknown) {
  return call("/bot/resources", { method: "PUT", body });
}

function putHealthcheck(body: Record<string, unknown>) {
  return call("/bot/healthcheck", {
    method: "PUT",
    body: {
      command: null,
      startPeriodSeconds: 60,
      readyDelaySeconds: null,
      readyTimeoutSeconds: null,
      ...body,
    },
  });
}

afterAll(async () => {
  await resetState();
});

beforeEach(async () => {
  await resetState();
  token = await register();
});

describe("without a session", () => {
  it.each([
    ["GET", "/bot/resources"],
    ["PUT", "/bot/resources"],
    ["GET", "/bot/healthcheck"],
    ["PUT", "/bot/healthcheck"],
  ])("refuses %s %s", async (method, path) => {
    expect((await request(path, { method })).status).toBe(401);
  });
});

describe("without a container image", () => {
  beforeEach(async () => {
    await createBot();
  });

  it.each([
    ["GET", "/bot/resources", undefined],
    ["PUT", "/bot/resources", { memoryLimitMb: 512, cpuLimit: null }],
    ["GET", "/bot/healthcheck", undefined],
  ])("answers %s %s with a 404", async (method, path, body) => {
    expect(await call(path, { method, body })).toEqual({
      status: 404,
      body: { message: "Container image not found" },
    });
  });
});

describe("with a container image", () => {
  beforeEach(async () => {
    await createBot();
    expect(
      (await call("/bot/container-image", { method: "POST", body: { url: "nginx:alpine" } }))
        .status,
    ).toBe(201);
  });

  describe("resources", () => {
    it("start without limits nor suggestion", async () => {
      expect(await call("/bot/resources")).toEqual({
        status: 200,
        body: {
          memoryLimitMb: null,
          cpuLimit: null,
          unsynced: [],
          suggestions: { memoryMb: null, cpu: null },
        },
      });
    });

    it("apply the limits to the running clusters right away, then remove them", async () => {
      await call("/clusters", { method: "PUT", body: [{ shardIds: [0] }] });

      const limited = await putResources({ memoryLimitMb: 256, cpuLimit: 0.5 });

      expect(limited).toMatchObject({
        status: 200,
        body: { memoryLimitMb: 256, cpuLimit: 0.5, unsynced: [], failed: [] },
      });
      expect((await inspectContainer(0))?.HostConfig).toMatchObject({
        Memory: 256 * MB,
        MemorySwap: 256 * MB,
        NanoCpus: 500_000_000,
      });

      const { MemTotal, NCPU } = await socket.info();
      const lifted = await putResources({ memoryLimitMb: null, cpuLimit: null });

      expect(lifted).toMatchObject({
        status: 200,
        body: { memoryLimitMb: null, cpuLimit: null, unsynced: [], failed: [] },
      });
      expect((await inspectContainer(0))?.HostConfig).toMatchObject({
        Memory: MemTotal,
        NanoCpus: NCPU * 1e9,
      });
    });

    it("give the limits to the containers created afterwards", async () => {
      await putResources({ memoryLimitMb: 128, cpuLimit: null });
      await call("/clusters", { method: "PUT", body: [{ shardIds: [0] }] });

      expect((await inspectContainer(0))?.HostConfig).toMatchObject({
        Memory: 128 * MB,
        MemorySwap: 128 * MB,
        NanoCpus: 0,
      });
    });

    it("list a cluster whose container lost the limits", async () => {
      await call("/clusters", { method: "PUT", body: [{ shardIds: [0] }, { shardIds: [1] }] });
      await putResources({ memoryLimitMb: 256, cpuLimit: null });
      const container = await inspectContainer(1);
      await socket.apiCall("POST", `/containers/${container?.Id}/update`, {
        body: JSON.stringify({ Memory: 128 * MB, MemorySwap: 128 * MB }),
        headers: { "Content-Type": "application/json" },
      });

      expect((await call("/bot/resources")).body).toMatchObject({ unsynced: [1] });
    });

    it("suggest limits from the stats history", async () => {
      const now = Date.now();
      await prisma.clusterSample.createMany({
        data: [3, 2, 1].map((days, index) => ({
          botId: BOT_ID,
          clusterId: index,
          at: new Date(now - days * DAY),
          cpuPercentage: 20 + index * 20,
          memoryUsage: BigInt((300 + index * 55) * MB),
          memoryPercentage: 5,
        })),
      });

      expect((await call("/bot/resources")).body).toMatchObject({
        suggestions: {
          memoryMb: { clusterId: 2, days: 3, peak: 410, suggested: 600 },
          cpu: { clusterId: 2, days: 3, peak: 0.6, suggested: 1 },
        },
      });
    });

    it.each([
      [{ memoryLimitMb: 32, cpuLimit: null }, "memoryLimitMb"],
      [{ memoryLimitMb: 512.5, cpuLimit: null }, "memoryLimitMb"],
      [{ memoryLimitMb: null, cpuLimit: 0.05 }, "cpuLimit"],
      [{ memoryLimitMb: null, cpuLimit: 1.234 }, "cpuLimit"],
      [{ memoryLimitMb: 512 }, "cpuLimit"],
    ])("refuse %o", async (body, path) => {
      const { status, body: error } = await putResources(body);

      expect(status).toBe(400);
      expect(error).toMatchObject({ issues: [{ path }] });
    });

    it("refuse more cpus than the host has", async () => {
      const { NCPU } = await socket.info();

      expect(await putResources({ memoryLimitMb: null, cpuLimit: 512 })).toEqual({
        status: 400,
        body: { message: `The host has ${NCPU} CPUs, use at most ${NCPU} cores` },
      });
    });
  });

  describe("healthcheck", () => {
    it("tells the image has none and the server defaults", async () => {
      expect(await call("/bot/healthcheck")).toEqual({
        status: 200,
        body: {
          command: null,
          source: "NONE",
          startPeriodSeconds: 60,
          readyDelaySeconds: null,
          readyTimeoutSeconds: null,
          imageHealthcheck: null,
          defaults: { readyDelaySeconds: 0, readyTimeoutSeconds: 300 },
        },
      });
    });

    it("hides the command from viewers but not from admins", async () => {
      const command = "curl -fsS -H 'Authorization: Bearer fake-secret-token' localhost/health";
      await putHealthcheck({ command, readyTimeoutSeconds: 120 });

      const healthcheckOf = async (user: typeof ADMIN, role: string) => {
        await addAdmin(token, user, role);
        const response = await request("/bot/healthcheck", { token: await logIn(user) });

        return { status: response.status, text: await response.text() };
      };

      const viewer = await healthcheckOf(VIEWER, "VIEWER");
      expect(viewer.status).toBe(200);
      expect(viewer.text).not.toContain("fake-secret-token");
      expect(JSON.parse(viewer.text)).toMatchObject({
        command: null,
        source: "COMMAND",
        imageHealthcheck: null,
        readyTimeoutSeconds: 120,
      });

      const admin = await healthcheckOf(ADMIN, "ADMIN");
      expect(JSON.parse(admin.text)).toMatchObject({ command, source: "COMMAND" });
    });

    it("is given to the clusters on their next deployment", async () => {
      await call("/clusters", { method: "PUT", body: [{ shardIds: [0] }] });

      const saved = await putHealthcheck({
        command: "test -f /etc/nginx/nginx.conf",
        startPeriodSeconds: 30,
        readyTimeoutSeconds: 120,
      });

      expect(saved).toMatchObject({
        status: 200,
        body: { command: "test -f /etc/nginx/nginx.conf", startPeriodSeconds: 30 },
      });
      expect(await call("/clusters/outdated")).toEqual({ status: 200, body: [0] });

      await call("/clusters", { method: "PUT", body: [{ id: 0, shardIds: [0] }] });

      const container = await inspectContainer(0);
      expect(container?.Config.Healthcheck).toMatchObject({
        Test: ["CMD-SHELL", "test -f /etc/nginx/nginx.conf"],
        StartPeriod: 30e9,
      });
      expect(container?.State.Health?.Status).toBe("healthy");
      expect(await call("/clusters/outdated")).toEqual({ status: 200, body: [] });
    });

    it("brings every cluster back when a redeployed cluster fails the healthcheck", async () => {
      await call("/clusters", { method: "PUT", body: [{ shardIds: [0] }, { shardIds: [1] }] });
      const previous = await Promise.all([containerId(0), containerId(1)]);

      await putHealthcheck({ command: "false", startPeriodSeconds: 0, readyTimeoutSeconds: 10 });
      expect((await call("/clusters/redeploy", { method: "POST" })).status).toBe(202);

      for (const id of [0, 1]) {
        expect(await containerId(id)).toBe(previous[id]);
        expect(await containerState(id)).toBe("running");
        expect(await previousContainerState(id)).toBeUndefined();
        expect((await inspectContainer(id))?.Config.Healthcheck).toBeUndefined();
      }
      expect(await call("/alerts?active=true")).toMatchObject({
        status: 200,
        body: [
          {
            clusterId: 0,
            kind: "DEPLOY_FAILED",
            message: expect.stringContaining("the container was not ready after 10 seconds"),
          },
        ],
      });
      expect(await call("/clusters/outdated")).toEqual({ status: 200, body: [0, 1] });
    });

    it("does not outdate the clusters for a new ready delay or timeout", async () => {
      await call("/clusters", { method: "PUT", body: [{ shardIds: [0] }] });

      await putHealthcheck({ readyDelaySeconds: 5, readyTimeoutSeconds: 60 });

      expect(await call("/clusters/outdated")).toEqual({ status: 200, body: [] });
    });

    it.each([
      [{ startPeriodSeconds: -1 }, "startPeriodSeconds"],
      [{ readyDelaySeconds: 1.5 }, "readyDelaySeconds"],
      [{ readyTimeoutSeconds: 5 }, "readyTimeoutSeconds"],
      [{ command: "x".repeat(1_025) }, "command"],
    ])("refuses %o", async (body, path) => {
      const { status, body: error } = await putHealthcheck(body);

      expect(status).toBe(400);
      expect(error).toMatchObject({ issues: [{ path }] });
    });
  });
});
