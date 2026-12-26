import { randomUUID } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConflictException, NotFoundException } from "#exceptions/http-exceptions";
import type { Deployment as DeploymentRow } from "#prisma/client";
import BotRepository from "#repositories/bot.repository";
import ContainerImageRepository from "#repositories/container-image.repository";
import DeploymentRepository from "#repositories/deployment.repository";
import ActivityService from "#services/activity.service";
import ClusterOperationService from "#services/cluster-operation.service";
import ClusterService, { type RolloutOutcome } from "#services/cluster.service";
import DeploymentService from "#services/deployment.service";
import DockerService from "#services/docker.service";

vi.mock("#services/activity.service", () => ({
  default: { recordBySystem: vi.fn() },
}));

vi.mock("#repositories/bot.repository", () => ({
  default: { findFirstId: vi.fn() },
}));

vi.mock("#repositories/container-image.repository", () => ({
  default: { findFirst: vi.fn(), findFirstAutoRollback: vi.fn(), updateAutoRollback: vi.fn() },
}));

vi.mock("#repositories/deployment.repository", () => ({
  default: {
    create: vi.fn(),
    findById: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    findLastSucceeded: vi.fn(),
    finish: vi.fn(),
    failRunning: vi.fn(),
    prune: vi.fn(),
  },
}));

vi.mock("#services/cluster.service", () => ({
  default: { redeploy: vi.fn() },
}));

vi.mock("#services/docker.service", () => ({
  default: { pullImage: vi.fn() },
}));

const BOT_ID = "424242424242424242";

const saved = {
  serverName: "registry.example.com:5000",
  image: "bot",
  tag: "1.0",
  username: "ci",
  password: "secret",
  memoryLimitMb: null,
  cpuLimit: null,
  healthcheckCommand: null,
  healthcheckStartPeriodSeconds: 60,
  networks: [],
};

const user = { id: "111111111111111111", username: "a1ex", displayName: "A1ex" };

function deployment(fields: Partial<DeploymentRow> = {}): DeploymentRow {
  return {
    id: randomUUID(),
    botId: BOT_ID,
    serverName: saved.serverName,
    image: saved.image,
    tag: saved.tag,
    status: "SUCCEEDED",
    message: null,
    source: "CI",
    userId: null,
    userName: null,
    rolledBackToId: null,
    startedAt: new Date("2026-12-01T10:00:00Z"),
    finishedAt: new Date("2026-12-01T10:01:00Z"),
    ...fields,
  };
}

function rollouts(...outcomes: RolloutOutcome[]) {
  vi.mocked(ClusterService.redeploy).mockImplementation((tag) =>
    Promise.resolve({
      clusters: [],
      deployed: {
        botId: BOT_ID,
        serverName: saved.serverName,
        image: saved.image,
        tag: tag ?? saved.tag,
      },
      finished: Promise.resolve(outcomes.shift() ?? { failure: null }),
    }),
  );
}

function pendingRollout() {
  let finish = (_outcome: RolloutOutcome) => {};
  const finished = new Promise<RolloutOutcome>((resolve) => (finish = resolve));
  vi.mocked(ClusterService.redeploy).mockResolvedValue({
    clusters: [],
    deployed: { botId: BOT_ID, ...saved, tag: "2.0" },
    finished,
  });

  return finish;
}

function created() {
  return vi.mocked(DeploymentRepository.create).mock.calls.map(([data]) => data);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(BotRepository.findFirstId).mockResolvedValue({ id: BOT_ID });
  vi.mocked(ContainerImageRepository.findFirst).mockResolvedValue(saved);
  vi.mocked(ContainerImageRepository.findFirstAutoRollback).mockResolvedValue({
    autoRollback: false,
  });
  vi.mocked(DeploymentRepository.create).mockImplementation((data) =>
    Promise.resolve(
      deployment({ ...data, status: "RUNNING", finishedAt: null, startedAt: new Date() }),
    ),
  );
  rollouts();
});

describe("recording", () => {
  it("records a CI deployment of the pulled tag, without a user", async () => {
    const started = await DeploymentService.deploy({ tag: "2.0" });

    expect(DockerService.pullImage).toHaveBeenCalledWith({ ...saved, tag: "2.0" });
    expect(ClusterService.redeploy).toHaveBeenCalledWith("2.0");
    expect(created()).toEqual([
      {
        botId: BOT_ID,
        serverName: saved.serverName,
        image: saved.image,
        tag: "2.0",
        source: "CI",
        userId: null,
        userName: null,
        rolledBackToId: null,
      },
    ]);
    expect(started).toEqual({
      id: expect.any(String),
      image: "registry.example.com:5000/bot:2.0",
      status: "RUNNING",
      message: null,
      startedAt: expect.any(String),
      finishedAt: null,
    });
  });

  it.each([
    ["display name", user, "A1ex"],
    ["username without a display name", { ...user, displayName: null }, "a1ex"],
  ])("records a dashboard redeploy of the saved tag with the %s", async (_case, by, name) => {
    await DeploymentService.redeploy(by);

    expect(ClusterService.redeploy).toHaveBeenCalledWith(undefined);
    expect(created()).toEqual([
      expect.objectContaining({ tag: "1.0", source: "DASHBOARD", userId: user.id, userName: name }),
    ]);
  });

  it.each([
    [{ failure: null }, "SUCCEEDED", null],
    [
      { failure: "Cluster 1 could not run the image", restored: true },
      "FAILED",
      "Cluster 1 could not run the image",
    ],
  ])("records how the rollout ended", async (outcome, status, message) => {
    const finish = pendingRollout();
    const { id } = await DeploymentService.deploy({ tag: "2.0" });

    expect(DeploymentRepository.finish).not.toHaveBeenCalled();
    finish(outcome);
    await ClusterOperationService.idle();

    expect(DeploymentRepository.finish).toHaveBeenCalledWith(id, {
      status,
      message,
      finishedAt: expect.any(Date),
    });
  });

  it("records a rollout that threw as failed", async () => {
    vi.mocked(ClusterService.redeploy).mockResolvedValue({
      clusters: [],
      deployed: { botId: BOT_ID, ...saved },
      finished: Promise.reject(new Error("Docker is gone")),
    });

    const { id } = await DeploymentService.deploy({ tag: "2.0" });
    await ClusterOperationService.idle();

    expect(DeploymentRepository.finish).toHaveBeenCalledWith(id, {
      status: "FAILED",
      message: "Docker is gone",
      finishedAt: expect.any(Date),
    });
  });

  it("keeps only the latest 100 deployments, and the live one", async () => {
    const live = deployment({ tag: "1.0" });
    vi.mocked(DeploymentRepository.findLastSucceeded).mockResolvedValue(live);

    await DeploymentService.deploy({ tag: "2.0" });

    expect(DeploymentRepository.prune).toHaveBeenCalledWith(BOT_ID, 100, live.id);
  });

  it("refuses to deploy before the setup is finished", async () => {
    vi.mocked(ContainerImageRepository.findFirst).mockResolvedValue(null);

    await expect(DeploymentService.deploy({ tag: "2.0" })).rejects.toMatchObject({
      status: 409,
      message: "No container image is registered, finish the setup in the dashboard first",
    });
    expect(DockerService.pullImage).not.toHaveBeenCalled();
  });

  it("records nothing when the tag cannot be pulled", async () => {
    vi.mocked(DockerService.pullImage).mockRejectedValue(
      new NotFoundException({ message: "Image registry.example.com:5000/bot:2.0 not found" }),
    );

    await expect(DeploymentService.deploy({ tag: "2.0" })).rejects.toMatchObject({ status: 404 });
    expect(ClusterService.redeploy).not.toHaveBeenCalled();
    expect(DeploymentRepository.create).not.toHaveBeenCalled();
  });

  it("records nothing when the layout is busy", async () => {
    vi.mocked(ClusterService.redeploy).mockRejectedValue(
      new ConflictException({
        message: "Another operation is running on the clusters, retry once it is done",
      }),
    );

    await expect(DeploymentService.redeploy(user)).rejects.toMatchObject({ status: 409 });
    expect(DeploymentRepository.create).not.toHaveBeenCalled();
  });

  it("follows a deployment with the webhook shape", async () => {
    const recorded = deployment({ tag: "2.0", status: "FAILED", message: "Not ready" });
    vi.mocked(DeploymentRepository.findById).mockResolvedValue(recorded);

    expect(await DeploymentService.get(recorded.id)).toEqual({
      id: recorded.id,
      image: "registry.example.com:5000/bot:2.0",
      status: "FAILED",
      message: "Not ready",
      startedAt: "2026-12-01T10:00:00.000Z",
      finishedAt: "2026-12-01T10:01:00.000Z",
    });
  });

  it("answers 404 for an unknown deployment", async () => {
    vi.mocked(DeploymentRepository.findById).mockResolvedValue(null);

    await expect(
      DeploymentService.get("0b6f6f8e-7c5e-4d55-9a8f-0f4b5a1d2c3e"),
    ).rejects.toMatchObject({
      status: 404,
      message: "Deployment 0b6f6f8e-7c5e-4d55-9a8f-0f4b5a1d2c3e not found",
    });
  });
});

describe("restart", () => {
  it("marks the deployments still running as interrupted", async () => {
    await DeploymentService.interrupt();

    expect(DeploymentRepository.failRunning).toHaveBeenCalledWith(
      "Interrupted by a restart",
      expect.any(Date),
    );
  });
});

describe("history", () => {
  it("flags the live deployment and the ones that can be rolled back to", async () => {
    const running = deployment({ tag: "4.0", status: "RUNNING", finishedAt: null });
    const live = deployment({ tag: "3.0" });
    const failed = deployment({ tag: "2.5", status: "FAILED", message: "Not ready" });
    const older = deployment({
      tag: "2.0",
      source: "DASHBOARD",
      userId: user.id,
      userName: "A1ex",
    });
    const otherImage = deployment({ image: "other-bot" });
    const liveTag = deployment({ tag: "3.0" });
    vi.mocked(DeploymentRepository.findMany).mockResolvedValue([
      running,
      live,
      failed,
      older,
      otherImage,
      liveTag,
    ]);
    vi.mocked(DeploymentRepository.count).mockResolvedValue(42);
    vi.mocked(DeploymentRepository.findLastSucceeded).mockResolvedValue(live);

    const { items, total } = await DeploymentService.getAll({ page: 3, limit: 6 });

    expect(DeploymentRepository.findMany).toHaveBeenCalledWith(BOT_ID, { skip: 12, take: 6 });
    expect(total).toBe(42);
    expect(items.map(({ tag, live, rollbackable }) => [tag, live, rollbackable])).toEqual([
      ["4.0", false, false],
      ["3.0", true, false],
      ["2.5", false, false],
      ["2.0", false, true],
      ["1.0", false, false],
      ["3.0", false, false],
    ]);
    expect(items[3].triggeredBy).toEqual({ id: user.id, name: "A1ex" });
    expect(items[0].triggeredBy).toBeNull();
  });

  it("is empty without a bot", async () => {
    vi.mocked(BotRepository.findFirstId).mockResolvedValue(null);

    expect(await DeploymentService.getAll({ page: 1, limit: 20 })).toEqual({ items: [], total: 0 });
  });
});

describe("rollback", () => {
  const live = deployment({ tag: "3.0" });

  beforeEach(() => {
    vi.mocked(DeploymentRepository.findLastSucceeded).mockResolvedValue(live);
  });

  it("redeploys the tag of the deployment and records who rolled back", async () => {
    const target = deployment({ tag: "2.0" });
    vi.mocked(DeploymentRepository.findById).mockResolvedValue(target);

    const rollback = await DeploymentService.rollBack(target.id, user);

    expect(ClusterService.redeploy).toHaveBeenCalledWith("2.0");
    expect(created()).toEqual([
      expect.objectContaining({
        tag: "2.0",
        source: "ROLLBACK",
        rolledBackToId: target.id,
        userId: user.id,
        userName: "A1ex",
      }),
    ]);
    expect(rollback).toMatchObject({
      tag: "2.0",
      status: "RUNNING",
      source: "ROLLBACK",
      rolledBackToId: target.id,
      triggeredBy: { id: user.id, name: "A1ex" },
      live: false,
      rollbackable: false,
    });
  });

  it("answers 404 for an unknown deployment", async () => {
    vi.mocked(DeploymentRepository.findById).mockResolvedValue(null);

    await expect(
      DeploymentService.rollBack("0b6f6f8e-7c5e-4d55-9a8f-0f4b5a1d2c3e", user),
    ).rejects.toMatchObject({
      status: 404,
      message: "Deployment 0b6f6f8e-7c5e-4d55-9a8f-0f4b5a1d2c3e not found",
    });
  });

  it.each([
    [
      "a failed deployment",
      deployment({ status: "FAILED" }),
      "Only a successful deployment can be rolled back to",
    ],
    [
      "a running deployment",
      deployment({ status: "RUNNING" }),
      "Only a successful deployment can be rolled back to",
    ],
    ["the live deployment", live, "The clusters already run this deployment"],
    [
      "an older deployment of the live tag",
      deployment({ tag: "3.0", source: "DASHBOARD" }),
      "The clusters already run the tag 3.0, which may have been pushed again since: roll back to another tag, such as a commit hash",
    ],
    [
      "another image",
      deployment({ image: "other-bot" }),
      "Only a deployment of the saved image registry.example.com:5000/bot can be rolled back to",
    ],
    [
      "another registry",
      deployment({ serverName: "ghcr.io" }),
      "Only a deployment of the saved image registry.example.com:5000/bot can be rolled back to",
    ],
  ])("refuses %s", async (_case, target, message) => {
    vi.mocked(DeploymentRepository.findById).mockResolvedValue(target);

    await expect(DeploymentService.rollBack(target.id, user)).rejects.toMatchObject({
      status: 409,
      message,
    });
    expect(ClusterService.redeploy).not.toHaveBeenCalled();
  });

  it("passes on the refusal of a busy layout", async () => {
    vi.mocked(DeploymentRepository.findById).mockResolvedValue(deployment({ tag: "2.0" }));
    vi.mocked(ClusterService.redeploy).mockRejectedValue(
      new ConflictException({
        message: "Another operation is running on the clusters, retry once it is done",
      }),
    );

    await expect(DeploymentService.rollBack(randomUUID(), user)).rejects.toMatchObject({
      status: 409,
    });
    expect(DeploymentRepository.create).not.toHaveBeenCalled();
  });
});

describe("auto rollback", () => {
  const lastSucceeded = deployment({ tag: "1.5" });

  beforeEach(() => {
    vi.mocked(ContainerImageRepository.findFirstAutoRollback).mockResolvedValue({
      autoRollback: true,
    });
    vi.mocked(DeploymentRepository.findLastSucceeded).mockResolvedValue(lastSucceeded);
  });

  it("redeploys the last successful deployment when a cluster could not go back", async () => {
    rollouts({ failure: "Cluster 0 could not run the image", restored: false });

    await DeploymentService.deploy({ tag: "2.0" });
    await ClusterOperationService.idle();

    expect(DeploymentRepository.findLastSucceeded).toHaveBeenCalledWith({
      botId: BOT_ID,
      serverName: saved.serverName,
      image: saved.image,
    });
    expect(vi.mocked(ClusterService.redeploy).mock.calls).toEqual([["2.0"], ["1.5"]]);
    expect(created()[1]).toEqual(
      expect.objectContaining({
        tag: "1.5",
        source: "AUTO_ROLLBACK",
        rolledBackToId: lastSucceeded.id,
        userId: null,
        userName: null,
      }),
    );
    expect(ActivityService.recordBySystem).toHaveBeenCalledExactlyOnceWith({
      action: "deployments.auto-rollback",
      details: { image: "registry.example.com:5000/bot:1.5" },
    });
  });

  it("stops when the automatic rollback fails too", async () => {
    rollouts(
      { failure: "Cluster 0 could not run 2.0", restored: false },
      { failure: "Cluster 0 could not run 1.5", restored: false },
    );

    await DeploymentService.deploy({ tag: "2.0" });
    await ClusterOperationService.idle();

    expect(ClusterService.redeploy).toHaveBeenCalledTimes(2);
    expect(DeploymentRepository.finish).toHaveBeenCalledTimes(2);
    expect(vi.mocked(DeploymentRepository.finish).mock.calls[1][1]).toMatchObject({
      status: "FAILED",
    });
  });

  it("does nothing when the setting is off", async () => {
    vi.mocked(ContainerImageRepository.findFirstAutoRollback).mockResolvedValue({
      autoRollback: false,
    });
    rollouts({ failure: "Cluster 0 could not run the image", restored: false });

    await DeploymentService.redeploy(user);
    await ClusterOperationService.idle();

    expect(ClusterService.redeploy).toHaveBeenCalledTimes(1);
    expect(ActivityService.recordBySystem).not.toHaveBeenCalled();
  });

  it("does nothing when every cluster went back to its previous container", async () => {
    rollouts({ failure: "Cluster 0 could not run the image", restored: true });

    await DeploymentService.deploy({ tag: "2.0" });
    await ClusterOperationService.idle();

    expect(ClusterService.redeploy).toHaveBeenCalledTimes(1);
    expect(ActivityService.recordBySystem).not.toHaveBeenCalled();
  });

  it("redeploys the last successful deployment when the rollout threw", async () => {
    vi.mocked(ClusterService.redeploy)
      .mockResolvedValueOnce({
        clusters: [],
        deployed: { botId: BOT_ID, ...saved, tag: "2.0" },
        finished: Promise.reject(new Error("Docker is gone")),
      })
      .mockResolvedValueOnce({
        clusters: [],
        deployed: { botId: BOT_ID, ...saved, tag: "1.5" },
        finished: Promise.resolve({ failure: null }),
      });

    await DeploymentService.deploy({ tag: "2.0" });
    await ClusterOperationService.idle();

    expect(vi.mocked(ClusterService.redeploy).mock.calls).toEqual([["2.0"], ["1.5"]]);
  });

  it("does nothing after a successful deployment", async () => {
    await DeploymentService.deploy({ tag: "2.0" });
    await ClusterOperationService.idle();

    expect(ClusterService.redeploy).toHaveBeenCalledTimes(1);
  });

  it("does nothing without a previous successful deployment", async () => {
    vi.mocked(DeploymentRepository.findLastSucceeded).mockResolvedValue(null);
    rollouts({ failure: "Cluster 0 could not run the image", restored: false });

    await DeploymentService.deploy({ tag: "2.0" });
    await ClusterOperationService.idle();

    expect(ClusterService.redeploy).toHaveBeenCalledTimes(1);
  });
});

describe("settings", () => {
  it("saves the auto rollback setting", async () => {
    vi.mocked(ContainerImageRepository.updateAutoRollback).mockResolvedValue({
      autoRollback: true,
    });

    expect(await DeploymentService.updateSettings({ autoRollback: true })).toEqual({
      autoRollback: true,
    });
    expect(ContainerImageRepository.updateAutoRollback).toHaveBeenCalledWith(true);
  });

  it("answers 404 before the setup is finished", async () => {
    vi.mocked(ContainerImageRepository.findFirstAutoRollback).mockResolvedValue(null);

    await expect(DeploymentService.getSettings()).rejects.toMatchObject({ status: 404 });
  });
});
