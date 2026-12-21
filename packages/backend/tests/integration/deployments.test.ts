import { afterAll, beforeEach, describe, expect, it } from "vitest";

import prisma from "#lib/database";
import type { Deployment } from "#prisma/client";
import DeploymentService from "#services/deployment.service";

import { BOT_ID, createBot, OWNER, register, request, resetState, settled } from "./helpers";

const SERVER = "docker.io";
const IMAGE = "library/nginx";
const UNKNOWN_ID = "0b6f6f8e-7c5e-4d55-9a8f-0f4b5a1d2c3e";

type DeploymentRecord = {
  id: string;
  tag: string;
  status: string;
  message: string | null;
  source: string;
  triggeredBy: { id: string; name: string } | null;
  rolledBackToId: string | null;
  live: boolean;
  rollbackable: boolean;
};

let token: string;

async function call(path: string, init: { method?: string; body?: unknown } = {}) {
  const response = await request(path, { ...init, token });

  return { status: response.status, body: (await response.json()) as unknown };
}

async function history(query = "") {
  const { body } = await call(`/deployments${query}`);

  return body as { items: DeploymentRecord[]; total: number };
}

function hoursAgo(hours: number) {
  return new Date(Date.now() - hours * 3_600_000);
}

async function seed(fields: Partial<Deployment> = {}) {
  return prisma.deployment.create({
    data: {
      botId: BOT_ID,
      serverName: SERVER,
      image: IMAGE,
      tag: "alpine",
      status: "SUCCEEDED",
      source: "CI",
      finishedAt: new Date(),
      ...fields,
    },
  });
}

afterAll(async () => {
  await resetState();
});

beforeEach(async () => {
  await resetState();
  token = await register();
  await createBot();

  expect(
    (await call("/bot/container-image", { method: "POST", body: { url: "nginx:alpine" } })).status,
  ).toBe(201);
  expect((await call("/clusters", { method: "PUT", body: [{ shardIds: [0] }] })).status).toBe(202);
  await settled();
});

describe("authentication", () => {
  it.each([
    ["GET", "/deployments"],
    ["GET", "/deployments/settings"],
    ["PUT", "/deployments/settings"],
    ["POST", `/deployments/${UNKNOWN_ID}/rollback`],
  ])("refuses %s %s without a session", async (method, path) => {
    const response = await request(path, {
      method,
      body: method === "GET" ? undefined : { autoRollback: true },
    });

    expect(response.status).toBe(401);
  });
});

describe("history", () => {
  it("records a dashboard redeploy with who started it", async () => {
    expect((await call("/clusters/redeploy", { method: "POST" })).status).toBe(202);
    await settled();

    expect(await history()).toEqual({
      items: [
        {
          id: expect.any(String),
          serverName: SERVER,
          image: IMAGE,
          tag: "alpine",
          status: "SUCCEEDED",
          message: null,
          source: "DASHBOARD",
          triggeredBy: { id: OWNER.id, name: OWNER.global_name },
          rolledBackToId: null,
          startedAt: expect.any(String),
          finishedAt: expect.any(String),
          live: true,
          rollbackable: false,
        },
      ],
      total: 1,
    });
  });

  it("lists the newest first, page by page", async () => {
    await seed({ tag: "1", startedAt: hoursAgo(3) });
    await seed({ tag: "2", startedAt: hoursAgo(2) });
    await seed({ tag: "3", startedAt: hoursAgo(1) });

    const first = await history("?limit=2");
    const second = await history("?limit=2&page=2");

    expect(first.items.map(({ tag }) => tag)).toEqual(["3", "2"]);
    expect(second.items.map(({ tag }) => tag)).toEqual(["1"]);
    expect(second.total).toBe(3);
  });

  it.each(["?page=0", "?limit=101", "?limit=many"])("rejects the query %s", async (query) => {
    expect((await call(`/deployments${query}`)).status).toBe(400);
  });

  it("keeps the latest 100", async () => {
    await prisma.deployment.createMany({
      data: Array.from({ length: 100 }, (_, index) => ({
        botId: BOT_ID,
        serverName: SERVER,
        image: IMAGE,
        tag: `old-${index}`,
        status: "SUCCEEDED" as const,
        source: "CI" as const,
        startedAt: hoursAgo(200 - index),
      })),
    });

    await call("/clusters/redeploy", { method: "POST" });
    await settled();

    const tags = (await prisma.deployment.findMany({ select: { tag: true } })).map(
      ({ tag }) => tag,
    );
    expect(tags).toHaveLength(100);
    expect(tags).not.toContain("old-0");
    expect(tags).toContain("old-1");
    expect(tags).toContain("alpine");
  });

  it("never prunes the live deployment", async () => {
    const live = await seed({ startedAt: hoursAgo(300) });
    await prisma.deployment.createMany({
      data: Array.from({ length: 100 }, (_, index) => ({
        botId: BOT_ID,
        serverName: SERVER,
        image: IMAGE,
        tag: `failed-${index}`,
        status: "FAILED" as const,
        source: "CI" as const,
        startedAt: hoursAgo(200 - index),
      })),
    });

    await call("/clusters/redeploy", { method: "POST" });
    await settled();

    const ids = (await prisma.deployment.findMany({ select: { id: true, tag: true } })).map(
      ({ id, tag }) => (id === live.id ? "live" : tag),
    );
    expect(ids).toHaveLength(101);
    expect(ids).toContain("live");
    expect(ids).not.toContain("failed-0");
    expect(ids).toContain("failed-1");
  });

  it("marks the deployments interrupted by a restart as failed", async () => {
    const interrupted = await seed({ status: "RUNNING", finishedAt: null });

    await DeploymentService.interrupt();

    expect((await history()).items).toEqual([
      expect.objectContaining({
        id: interrupted.id,
        status: "FAILED",
        message: "Interrupted by a restart",
      }),
    ]);
  });

  it("goes with the bot", async () => {
    await seed();

    await prisma.bot.deleteMany();

    expect(await prisma.deployment.count()).toBe(0);
  });
});

describe("rollback", () => {
  async function savedImage() {
    const { body } = await call("/bot/container-image");

    return (body as { url: string }).url;
  }

  it("redeploys the tag of an older deployment and saves it", async () => {
    const target = await seed({ startedAt: hoursAgo(2) });
    await seed({ tag: "broken", startedAt: hoursAgo(1) });
    await prisma.containerImage.updateMany({ data: { tag: "broken" } });

    const started = await call(`/deployments/${target.id}/rollback`, { method: "POST" });

    expect(started).toMatchObject({
      status: 202,
      body: {
        tag: "alpine",
        status: "RUNNING",
        source: "ROLLBACK",
        rolledBackToId: target.id,
        triggeredBy: { id: OWNER.id, name: OWNER.global_name },
      },
    });
    await settled();

    const { items } = await history();
    expect(
      items.map(({ tag, source, status, live, rollbackable }) => [
        tag,
        source,
        status,
        live,
        rollbackable,
      ]),
    ).toEqual([
      ["alpine", "ROLLBACK", "SUCCEEDED", true, false],
      ["broken", "CI", "SUCCEEDED", false, true],
      ["alpine", "CI", "SUCCEEDED", false, false],
    ]);
    expect(await savedImage()).toBe(`${SERVER}/${IMAGE}:alpine`);
  });

  it("answers 404 for an unknown deployment", async () => {
    expect(await call(`/deployments/${UNKNOWN_ID}/rollback`, { method: "POST" })).toEqual({
      status: 404,
      body: { message: `Deployment ${UNKNOWN_ID} not found` },
    });
  });

  it("rejects an id that is not a UUID", async () => {
    expect((await call("/deployments/latest/rollback", { method: "POST" })).status).toBe(400);
  });

  it.each([
    [
      "a failed deployment",
      { status: "FAILED" as const, startedAt: hoursAgo(2) },
      "Only a successful deployment can be rolled back to",
    ],
    [
      "another image",
      { image: "library/httpd", startedAt: hoursAgo(2) },
      `Only a deployment of the saved image ${SERVER}/${IMAGE} can be rolled back to`,
    ],
    ["the live deployment", { startedAt: hoursAgo(0) }, "The clusters already run this deployment"],
    [
      "an older deployment of the live tag",
      { tag: "live", startedAt: hoursAgo(2) },
      "The clusters already run the tag live, which may have been pushed again since: roll back to another tag, such as a commit hash",
    ],
  ])("answers 409 for %s", async (_case, fields, message) => {
    await seed({ tag: "live", startedAt: hoursAgo(1) });
    const target = await seed(fields);

    expect(await call(`/deployments/${target.id}/rollback`, { method: "POST" })).toEqual({
      status: 409,
      body: { message },
    });
    expect(await history()).toMatchObject({ total: 2 });
  });

  it("answers 404 when the tag is gone from the machine and the registry", async () => {
    await seed({ tag: "live", startedAt: hoursAgo(1) });
    const target = await seed({ tag: "hallmaster-missing-tag", startedAt: hoursAgo(2) });

    expect(await call(`/deployments/${target.id}/rollback`, { method: "POST" })).toEqual({
      status: 404,
      body: { message: `Image ${SERVER}/${IMAGE}:hallmaster-missing-tag not found` },
    });
    expect(await history()).toMatchObject({ total: 2 });
  });

  it("answers 409 while another operation runs on the clusters", async () => {
    const target = await seed({ startedAt: hoursAgo(2) });
    await seed({ tag: "live", startedAt: hoursAgo(1) });

    expect((await call("/clusters/redeploy", { method: "POST" })).status).toBe(202);
    expect(await call(`/deployments/${target.id}/rollback`, { method: "POST" })).toEqual({
      status: 409,
      body: { message: "Another operation is running on the clusters, retry once it is done" },
    });
    await settled();
  });
});

describe("settings", () => {
  it("turns the automatic rollback on", async () => {
    expect(await call("/deployments/settings")).toEqual({
      status: 200,
      body: { autoRollback: false },
    });

    expect(
      await call("/deployments/settings", { method: "PUT", body: { autoRollback: true } }),
    ).toEqual({ status: 200, body: { autoRollback: true } });
    expect((await call("/deployments/settings")).body).toEqual({ autoRollback: true });
  });

  it("rejects a setting that is not a boolean", async () => {
    expect(
      (await call("/deployments/settings", { method: "PUT", body: { autoRollback: "yes" } }))
        .status,
    ).toBe(400);
  });

  it("answers 404 without a container image", async () => {
    await prisma.containerImage.deleteMany();

    expect(await call("/deployments/settings")).toEqual({
      status: 404,
      body: { message: "Container image not found" },
    });
  });
});
