import { afterAll, beforeEach, describe, expect, it } from "vitest";

import prisma from "#lib/database";

import {
  containerId,
  containerState,
  createBot,
  openEvents,
  previousContainerState,
  register,
  removeContainerOutsideHallMaster,
  request,
  resetState,
  settled,
  stopContainerOutsideHallMaster,
} from "./helpers";

type Cluster = { id: number; shardIds: number[]; status: string };

let token: string;

async function call(path: string, init: { method?: string; body?: unknown } = {}) {
  const response = await request(path, { ...init, token });
  const body = (await response.json()) as unknown;
  await settled();

  return { status: response.status, body };
}

async function applyLayout(layout: { id?: number; shardIds: number[] }[]) {
  const { status, body } = await call("/clusters", { method: "PUT", body: layout });
  expect(status).toBe(202);

  return body as Cluster[];
}

afterAll(async () => {
  await resetState();
});

beforeEach(async () => {
  await resetState();
  token = await register();
  await createBot();

  const { status } = await call("/bot/container-image", {
    method: "POST",
    body: { url: "nginx:alpine" },
  });
  expect(status).toBe(201);
});

describe("cluster layout", () => {
  it("starts every cluster of a new layout", async () => {
    const clusters = await applyLayout([{ shardIds: [0] }, { shardIds: [1, 2] }]);

    expect(clusters).toEqual([
      { id: 0, shardIds: [0], status: "STARTING" },
      { id: 1, shardIds: [1, 2], status: "WAITING" },
    ]);
    expect((await call("/clusters")).body).toEqual([
      { id: 0, shardIds: [0], status: "RUNNING" },
      { id: 1, shardIds: [1, 2], status: "RUNNING" },
    ]);
    expect(await containerState(0)).toBe("running");
    expect(await containerState(1)).toBe("running");
    expect((await call("/bot")).body).toMatchObject({ shards: 3 });
  });

  it("keeps a stopped cluster stopped when the layout changes", async () => {
    await applyLayout([{ shardIds: [0] }]);
    await call("/clusters/0/stop", { method: "POST" });

    const clusters = await applyLayout([{ id: 0, shardIds: [0] }, { shardIds: [1] }]);

    expect(clusters).toEqual([
      { id: 0, shardIds: [0], status: "STOPPED" },
      { id: 1, shardIds: [1], status: "STARTING" },
    ]);
  });

  it("recreates a cluster whose container was removed outside HallMaster", async () => {
    await applyLayout([{ shardIds: [0] }]);
    await removeContainerOutsideHallMaster(0);

    const clusters = await applyLayout([{ id: 0, shardIds: [0] }]);

    expect(clusters).toEqual([{ id: 0, shardIds: [0], status: "STARTING" }]);
    expect(await containerState(0)).toBe("running");
  });

  it("replaces a leftover container that has the name of a cluster", async () => {
    await applyLayout([{ shardIds: [0] }]);
    await prisma.cluster.deleteMany();

    const clusters = await applyLayout([{ shardIds: [0] }]);

    expect(clusters).toEqual([{ id: 0, shardIds: [0], status: "STARTING" }]);
    expect(await containerState(0)).toBe("running");
  });
});

describe("cluster actions", () => {
  beforeEach(async () => {
    await applyLayout([{ shardIds: [0] }, { shardIds: [1] }]);
  });

  it("stops and starts a single cluster", async () => {
    expect((await call("/clusters/0/stop", { method: "POST" })).body).toMatchObject({
      status: "STOPPED",
    });
    expect(await containerState(0)).toBe("exited");
    expect(await containerState(1)).toBe("running");

    expect((await call("/clusters/0/start", { method: "POST" })).body).toMatchObject({
      status: "RUNNING",
    });
    expect(await containerState(0)).toBe("running");
  });

  it("remembers since when a cluster is stopped on purpose", async () => {
    const stoppedAt = async (id: number) =>
      (await prisma.cluster.findFirstOrThrow({ where: { id } })).stoppedAt;

    expect(await stoppedAt(0)).toBeNull();

    await call("/clusters/0/stop", { method: "POST" });
    const since = await stoppedAt(0);
    expect(since).toBeInstanceOf(Date);

    await call("/clusters/0/stop", { method: "POST" });
    await call("/clusters/stop", { method: "POST" });
    expect(await stoppedAt(0)).toEqual(since);
    expect(await stoppedAt(1)).toBeInstanceOf(Date);

    await call("/clusters/0/start", { method: "POST" });
    expect(await stoppedAt(0)).toBeNull();
    expect(await stoppedAt(1)).toBeInstanceOf(Date);

    await call("/clusters/start", { method: "POST" });
    expect(await stoppedAt(1)).toBeNull();
  });

  it("recreates the container of a cluster removed outside HallMaster", async () => {
    await removeContainerOutsideHallMaster(1);

    expect((await call("/clusters/1/start", { method: "POST" })).body).toMatchObject({
      status: "RUNNING",
    });
    expect(await containerState(1)).toBe("running");

    await removeContainerOutsideHallMaster(1);

    expect((await call("/clusters/1/restart", { method: "POST" })).body).toMatchObject({
      status: "RUNNING",
    });
    expect(await containerState(1)).toBe("running");
  });

  it("reports the failures of an action applied to every cluster", async () => {
    await removeContainerOutsideHallMaster(1);
    await prisma.containerImage.updateMany({ data: { image: "Not A Valid Reference" } });

    const { body } = await call("/clusters/restart", { method: "POST" });

    expect(body).toEqual({
      succeeded: [0],
      failed: [{ id: 1, reason: expect.any(String) }],
    });
  });

  it("stops and starts every cluster", async () => {
    expect((await call("/clusters/stop", { method: "POST" })).body).toEqual({
      succeeded: [0, 1],
      failed: [],
    });
    expect(await containerState(0)).toBe("exited");
    expect(await containerState(1)).toBe("exited");

    expect((await call("/clusters/start", { method: "POST" })).body).toEqual({
      succeeded: [0, 1],
      failed: [],
    });
    expect(await containerState(0)).toBe("running");
    expect(await containerState(1)).toBe("running");
  });

  it("removes a running cluster", async () => {
    const { status } = await call("/clusters/0", { method: "DELETE" });

    expect(status).toBe(200);
    expect(await containerState(0)).toBeUndefined();
    expect((await call("/clusters")).body).toEqual([{ id: 1, shardIds: [1], status: "RUNNING" }]);
  });

  it("removes the bot and its containers", async () => {
    const { status } = await call("/bot", { method: "DELETE" });

    expect(status).toBe(200);
    expect(await containerState(0)).toBeUndefined();
    expect(await containerState(1)).toBeUndefined();
  });
});

describe("observed cluster status", () => {
  beforeEach(async () => {
    await applyLayout([{ shardIds: [0] }]);
  });

  it("reports a container stopped outside HallMaster as an error", async () => {
    await stopContainerOutsideHallMaster(0);

    expect((await call("/clusters/0")).body).toMatchObject({ status: "ERROR" });
  });

  it("reports a removed container as an error", async () => {
    await removeContainerOutsideHallMaster(0);

    expect((await call("/clusters/0")).body).toMatchObject({ status: "ERROR" });
  });
});

describe("cluster monitoring", () => {
  beforeEach(async () => {
    await applyLayout([{ shardIds: [0] }]);
  });

  it("returns the stats of a running cluster", async () => {
    const { status, body } = await call("/clusters/0/stats");

    expect(status).toBe(200);
    expect(body).toMatchObject({
      cpuPercentage: expect.any(Number),
      memory: { usage: expect.any(Number), percentage: expect.any(Number) },
    });
  });

  it("refuses the stats of a stopped cluster", async () => {
    await call("/clusters/0/stop", { method: "POST" });

    const { status, body } = await call("/clusters/0/stats");

    expect(status).toBe(400);
    expect(body).toEqual({ message: "Cluster 0 is not running" });
  });

  it("returns the logs of a cluster", async () => {
    const { status, body } = await call("/clusters/0/logs");

    expect(status).toBe(200);
    expect(body).toEqual(expect.any(Array));
  });
});

describe("cluster streams", () => {
  beforeEach(async () => {
    await applyLayout([{ shardIds: [0] }]);
  });

  it("streams the clusters", async () => {
    const stream = await openEvents("/clusters/sse?interval=1", token);

    expect(stream.contentType).toContain("text/event-stream");
    expect(await stream.read(1)).toEqual([[{ id: 0, shardIds: [0], status: "RUNNING" }]]);
  });

  it("streams the stats of every running cluster", async () => {
    const [stats] = await (await openEvents("/clusters/stats/sse?interval=1", token)).read(1);

    expect(stats).toMatchObject({ 0: { cpuPercentage: expect.any(Number) } });
  });

  it("streams the stats of a cluster", async () => {
    const events = await (await openEvents("/clusters/0/stats/sse", token)).read(2);

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ memory: { usage: expect.any(Number) } });
  });

  it("streams the new log lines of a cluster", async () => {
    const stream = await openEvents("/clusters/0/logs/sse", token);
    await call("/clusters/0/restart", { method: "POST" });

    const [log] = await stream.read(1);

    expect(log).toMatchObject({ content: expect.any(String), stream: expect.any(String) });
  });

  it("streams the logs of a stopped cluster once it starts again", async () => {
    await call("/clusters/0/stop", { method: "POST" });
    const stream = await openEvents("/clusters/0/logs/sse", token);
    await call("/clusters/0/start", { method: "POST" });

    const [log] = await stream.read(1);

    expect(log).toMatchObject({ content: expect.any(String), stream: expect.any(String) });
  });

  it("refuses to stream an unknown cluster", async () => {
    const response = await request("/clusters/42/stats/sse", { token });

    expect(response.status).toBe(404);
  });
});

describe("redeploy", () => {
  it("replaces every cluster with the saved settings and keeps their status", async () => {
    await applyLayout([{ shardIds: [0] }, { shardIds: [1] }]);
    await call("/clusters/1/stop", { method: "POST" });
    const previous = await containerId(0);

    const { status, body } = await call("/clusters/redeploy", { method: "POST" });

    expect(status).toBe(202);
    expect(body).toEqual([
      { id: 0, shardIds: [0], status: "UPDATING" },
      { id: 1, shardIds: [1], status: "WAITING" },
    ]);
    expect((await call("/clusters")).body).toEqual([
      { id: 0, shardIds: [0], status: "RUNNING" },
      { id: 1, shardIds: [1], status: "STOPPED" },
    ]);
    expect(await containerId(0)).not.toBe(previous);
    expect(await previousContainerState(0)).toBeUndefined();
  });

  it("refuses a redeploy without a container image", async () => {
    await prisma.containerImage.deleteMany();

    expect(await call("/clusters/redeploy", { method: "POST" })).toEqual({
      status: 404,
      body: { message: "Container image not found" },
    });
  });
});
