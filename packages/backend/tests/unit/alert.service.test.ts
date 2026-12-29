import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Alert } from "#prisma/client";
import AlertRepository from "#repositories/alert.repository";
import BotRepository from "#repositories/bot.repository";
import ClusterRepository from "#repositories/cluster.repository";
import type { DockerEvent, DockerEventAction } from "#schemas/docker.schema";
import AlertWebhookService from "#services/alert-webhook.service";
import AlertService from "#services/alert.service";
import ClusterOperationService from "#services/cluster-operation.service";
import DockerService from "#services/docker.service";

vi.mock("#repositories/alert.repository", () => ({
  default: {
    create: vi.fn(),
    findLogs: vi.fn(),
    findFirstActiveByKind: vi.fn(),
    findMany: vi.fn(),
    findManyActive: vi.fn(),
    resolve: vi.fn(),
    updateMessage: vi.fn(),
  },
}));

vi.mock("#repositories/bot.repository", () => ({
  default: {
    findFirst: vi.fn(),
    findFirstId: vi.fn(),
  },
}));

vi.mock("#repositories/cluster.repository", () => ({
  default: {
    findManyWithContainerId: vi.fn(),
  },
}));

vi.mock("#services/alert-webhook.service", () => ({
  default: {
    alertRaised: vi.fn(),
    alertResolved: vi.fn(),
  },
}));

vi.mock("#services/docker.service", () => ({
  default: {
    containerLogs: vi.fn(),
    containerStartedAt: vi.fn(),
    containerStates: vi.fn(),
  },
}));

const MINUTE = 60_000;
const REMOVED = "Container removed outside HallMaster";

type GivenCluster = {
  id: number;
  desiredStatus?: "RUNNING" | "STOPPED";
  state?: string;
  startedAt?: Date;
};

let alerts: Alert[];
let day = 0;

function givenClusters(clusters: GivenCluster[]) {
  vi.mocked(ClusterRepository.findManyWithContainerId).mockResolvedValue(
    clusters.map(({ id, desiredStatus = "RUNNING" }) => ({
      id,
      shardIds: [id],
      desiredStatus,
      containerId: `container-${id}`,
    })),
  );
  vi.mocked(DockerService.containerStates).mockResolvedValue(
    new Map(
      clusters.flatMap(({ id, state }) =>
        state === undefined ? [] : [[`container-${id}`, state] as const],
      ),
    ),
  );
  vi.mocked(DockerService.containerStartedAt).mockImplementation((containerId) =>
    Promise.resolve(clusters.find(({ id }) => `container-${id}` === containerId)?.startedAt),
  );
}

function givenAlert(alert: Pick<Alert, "clusterId" | "kind">) {
  alerts.push({
    id: `alert-${alerts.length}`,
    botId: "bot",
    message: "Given",
    shardIds: [],
    startedAt: new Date(),
    resolvedAt: null,
    ...alert,
  });
}

function event(Action: DockerEventAction, clusterId: number, at = Date.now()): DockerEvent {
  return {
    Action,
    Actor: { ID: `container-${clusterId}`, Attributes: { exitCode: "1" } },
    timeNano: at * 1_000_000,
  };
}

const active = () =>
  alerts
    .filter(({ resolvedAt }) => resolvedAt === null)
    .map(({ clusterId, kind }) => ({ clusterId, kind }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 0, ++day));

  alerts = [];
  vi.mocked(DockerService.containerLogs).mockResolvedValue([]);
  vi.mocked(BotRepository.findFirstId).mockResolvedValue({ id: "bot" });
  vi.mocked(BotRepository.findFirst).mockResolvedValue({ id: "bot", totalShards: 2 });
  vi.mocked(AlertRepository.create).mockImplementation((data) => {
    const alert = { id: `alert-${alerts.length}`, resolvedAt: null, shardIds: [], ...data };
    alerts.push(alert);

    return Promise.resolve(alert);
  });
  vi.mocked(AlertRepository.findManyActive).mockImplementation((_botId, clusterId) =>
    Promise.resolve(
      alerts.filter(
        (alert) =>
          alert.resolvedAt === null && (clusterId === undefined || alert.clusterId === clusterId),
      ),
    ),
  );
  vi.mocked(AlertRepository.findFirstActiveByKind).mockImplementation((_botId, kind) =>
    Promise.resolve(
      alerts.find((alert) => alert.resolvedAt === null && alert.kind === kind) ?? null,
    ),
  );
  vi.mocked(AlertRepository.updateMessage).mockImplementation((id, message) => {
    for (const alert of alerts) {
      if (alert.id === id) alert.message = message;
    }

    return Promise.resolve();
  });
  vi.mocked(AlertRepository.resolve).mockImplementation((ids, resolvedAt) => {
    for (const alert of alerts) {
      if (ids.includes(alert.id)) alert.resolvedAt = resolvedAt;
    }

    return Promise.resolve();
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("handle", () => {
  it("raises a stopped alert when a running cluster exits", async () => {
    givenClusters([{ id: 0 }]);

    await AlertService.handle(event("die", 0));

    expect(alerts).toEqual([
      expect.objectContaining({ clusterId: 0, kind: "STOPPED", message: "Exited with code 1" }),
    ]);
  });

  it("raises a stopped alert when the container is removed outside HallMaster", async () => {
    givenClusters([{ id: 0 }]);

    await AlertService.handle(event("destroy", 0));

    expect(alerts).toEqual([expect.objectContaining({ kind: "STOPPED", message: REMOVED })]);
  });

  it("ignores the exit of a cluster stopped on purpose", async () => {
    givenClusters([{ id: 0, desiredStatus: "STOPPED" }]);

    await AlertService.handle(event("die", 0));
    await AlertService.handle(event("destroy", 0));

    expect(alerts).toEqual([]);
  });

  it("ignores the containers that no cluster owns anymore", async () => {
    givenClusters([{ id: 0 }]);

    await AlertService.handle({
      ...event("destroy", 0),
      Actor: { ID: "old", Attributes: { exitCode: "0" } },
    });

    expect(alerts).toEqual([]);
  });

  it("ignores the exits caused by HallMaster operations", async () => {
    givenClusters([{ id: 0 }]);

    let finish = () => {};
    const operation = ClusterOperationService.run(
      [0],
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    const during = Date.now();

    await AlertService.handle(event("die", 0));
    vi.advanceTimersByTime(3_000);
    finish();
    await operation;

    await AlertService.handle(event("die", 0, during));
    vi.advanceTimersByTime(500);
    await AlertService.handle(event("die", 0));

    expect(alerts).toEqual([]);

    vi.advanceTimersByTime(10_000);
    await AlertService.handle(event("die", 0));

    expect(active()).toEqual([{ clusterId: 0, kind: "STOPPED" }]);
  });

  it("does not raise the same stopped alert twice", async () => {
    givenClusters([{ id: 0 }]);

    await AlertService.handle(event("die", 0));
    await AlertService.handle(event("die", 0));

    expect(active()).toEqual([{ clusterId: 0, kind: "STOPPED" }]);
  });

  it("says the container was removed when it exited just before", async () => {
    givenClusters([{ id: 0 }]);

    await AlertService.handle(event("die", 0));
    await AlertService.handle(event("destroy", 0));

    expect(alerts).toEqual([
      expect.objectContaining({ kind: "STOPPED", message: REMOVED, resolvedAt: null }),
    ]);
  });

  it("replaces a crash loop with a stopped alert once the container is removed", async () => {
    givenClusters([{ id: 0 }]);
    givenAlert({ clusterId: 0, kind: "CRASH_LOOP" });

    await AlertService.handle(event("destroy", 0));

    expect(active()).toEqual([{ clusterId: 0, kind: "STOPPED" }]);
    expect(alerts[0]?.resolvedAt).toEqual(new Date());
  });

  it("resolves the stopped alert once the cluster starts again", async () => {
    givenClusters([{ id: 0 }, { id: 1 }]);

    await AlertService.handle(event("die", 0));
    await AlertService.handle(event("die", 1));
    await AlertService.handle(event("start", 0));

    expect(active()).toEqual([{ clusterId: 1, kind: "STOPPED" }]);
    expect(alerts[0]?.resolvedAt).toEqual(new Date());
  });

  it("raises a crash loop alert after three exits within ten minutes", async () => {
    givenClusters([{ id: 0 }]);

    for (let exit = 0; exit < 3; exit++) {
      await AlertService.handle(event("die", 0));
      await AlertService.handle(event("start", 0));
      vi.advanceTimersByTime(4 * MINUTE);
    }

    expect(active()).toEqual([{ clusterId: 0, kind: "CRASH_LOOP" }]);

    await AlertService.handle(event("die", 0));

    expect(active()).toEqual([{ clusterId: 0, kind: "CRASH_LOOP" }]);
  });

  it("does not count the exits older than ten minutes", async () => {
    givenClusters([{ id: 0 }]);

    for (let exit = 0; exit < 3; exit++) {
      await AlertService.handle(event("die", 0));
      await AlertService.handle(event("start", 0));
      vi.advanceTimersByTime(6 * MINUTE);
    }

    expect(alerts.map(({ kind }) => kind)).toEqual(["STOPPED", "STOPPED", "STOPPED"]);
    expect(active()).toEqual([]);
  });

  it("keeps an out of memory alert as an event that is already over", async () => {
    givenClusters([{ id: 0 }]);

    await AlertService.handle(event("oom", 0));

    expect(alerts).toEqual([
      expect.objectContaining({
        kind: "OOM_KILLED",
        startedAt: new Date(),
        resolvedAt: new Date(),
      }),
    ]);
  });
});

describe("reconcile", () => {
  it("raises a stopped alert for a cluster that should run but does not", async () => {
    givenClusters([
      { id: 0, state: "exited" },
      { id: 1 },
      { id: 2, state: "running" },
      { id: 3, state: "restarting" },
      { id: 4, state: "exited", desiredStatus: "STOPPED" },
    ]);

    await AlertService.reconcile();

    expect(alerts).toHaveLength(2);
    expect(alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ clusterId: 0, kind: "STOPPED", message: "Container is exited" }),
        expect.objectContaining({ clusterId: 1, kind: "STOPPED", message: REMOVED }),
      ]),
    );
  });

  it("keeps the crash loop alone for a cluster that stays down after it", async () => {
    givenClusters([{ id: 0, state: "exited" }]);
    givenAlert({ clusterId: 0, kind: "CRASH_LOOP" });

    await AlertService.reconcile();

    expect(active()).toEqual([{ clusterId: 0, kind: "CRASH_LOOP" }]);
  });

  it("replaces the crash loop of a cluster whose container is gone", async () => {
    givenClusters([{ id: 0 }, { id: 1 }]);
    givenAlert({ clusterId: 0, kind: "CRASH_LOOP" });
    givenAlert({ clusterId: 1, kind: "STOPPED" });

    await AlertService.reconcile();

    expect(active()).toEqual([
      { clusterId: 1, kind: "STOPPED" },
      { clusterId: 0, kind: "STOPPED" },
    ]);
    expect(alerts.filter(({ kind }) => kind === "STOPPED").map(({ message }) => message)).toEqual([
      REMOVED,
      REMOVED,
    ]);
  });

  it("leaves the clusters under a HallMaster operation alone", async () => {
    givenClusters([{ id: 0, state: "exited" }]);

    await ClusterOperationService.run([0], () => AlertService.reconcile());

    expect(alerts).toEqual([]);
  });

  it("resolves the alerts that no longer apply", async () => {
    givenClusters([
      { id: 0, state: "running" },
      { id: 1, state: "exited", desiredStatus: "STOPPED" },
      { id: 2, state: "exited" },
    ]);
    givenAlert({ clusterId: 0, kind: "STOPPED" });
    givenAlert({ clusterId: 1, kind: "STOPPED" });
    givenAlert({ clusterId: 1, kind: "CRASH_LOOP" });
    givenAlert({ clusterId: 2, kind: "STOPPED" });
    givenAlert({ clusterId: 7, kind: "STOPPED" });

    await AlertService.reconcile();

    expect(active()).toEqual([{ clusterId: 2, kind: "STOPPED" }]);
  });

  it("resolves a crash loop once the cluster stayed up for ten minutes", async () => {
    givenClusters([
      { id: 0, state: "running", startedAt: new Date(Date.now() - 11 * MINUTE) },
      { id: 1, state: "running", startedAt: new Date(Date.now() - 2 * MINUTE) },
    ]);
    givenAlert({ clusterId: 0, kind: "CRASH_LOOP" });
    givenAlert({ clusterId: 1, kind: "CRASH_LOOP" });

    await AlertService.reconcile();

    expect(active()).toEqual([{ clusterId: 1, kind: "CRASH_LOOP" }]);
  });

  it("leaves the alerts about the whole bot alone", async () => {
    givenClusters([{ id: 0, state: "running" }]);
    givenAlert({ clusterId: null, kind: "MORE_SHARDS_RECOMMENDED" });

    await AlertService.reconcile();
    await AlertService.deployed([0]);

    expect(active()).toEqual([{ clusterId: null, kind: "MORE_SHARDS_RECOMMENDED" }]);
  });

  it("does nothing before a bot is registered", async () => {
    vi.mocked(BotRepository.findFirstId).mockResolvedValue(null);

    await AlertService.reconcile();

    expect(ClusterRepository.findManyWithContainerId).not.toHaveBeenCalled();
  });
});

describe("discord notifications", () => {
  it("passes every raised alert on", async () => {
    givenClusters([{ id: 0 }]);

    await AlertService.handle(event("die", 0));

    expect(AlertWebhookService.alertRaised).toHaveBeenCalledWith(
      "bot",
      expect.objectContaining({ clusterId: 0, kind: "STOPPED", message: "Exited with code 1" }),
    );
    expect(AlertWebhookService.alertResolved).not.toHaveBeenCalled();
  });

  it("passes the resolved alerts on with when they were resolved", async () => {
    givenClusters([{ id: 0 }]);
    await AlertService.handle(event("die", 0));

    const startedAgain = Date.now() + 5 * MINUTE;
    await AlertService.handle(event("start", 0, startedAgain));

    expect(AlertWebhookService.alertResolved).toHaveBeenCalledWith(
      "bot",
      expect.objectContaining({
        clusterId: 0,
        kind: "STOPPED",
        resolvedAt: new Date(startedAgain),
      }),
    );
  });

  it("passes nothing on when no alert changes", async () => {
    givenClusters([{ id: 0, state: "running" }]);

    await AlertService.reconcile();

    expect(AlertWebhookService.alertRaised).not.toHaveBeenCalled();
    expect(AlertWebhookService.alertResolved).not.toHaveBeenCalled();
  });
});

describe("deployment alerts", () => {
  it("keeps one alert per cluster for the last failed deployment", async () => {
    await AlertService.deploymentFailed(1, "Did not start: the container exited with code 1");
    await AlertService.deploymentFailed(1, "Did not start: the container exited with code 2");

    expect(
      alerts
        .filter(({ resolvedAt }) => resolvedAt === null)
        .map(({ clusterId, kind, message }) => ({ clusterId, kind, message })),
    ).toEqual([
      {
        clusterId: 1,
        kind: "DEPLOY_FAILED",
        message: "Did not start: the container exited with code 2",
      },
    ]);
  });

  it("passes a failed deployment and its resolution on to the webhook", async () => {
    await AlertService.deploymentFailed(1, "Did not start");
    expect(AlertWebhookService.alertRaised).toHaveBeenCalledOnce();

    await AlertService.deployed([1]);
    expect(AlertWebhookService.alertResolved).toHaveBeenCalledOnce();
  });

  it("resolves the failed deployments of the clusters deployed since", async () => {
    givenAlert({ clusterId: 0, kind: "DEPLOY_FAILED" });
    givenAlert({ clusterId: 1, kind: "DEPLOY_FAILED" });
    givenAlert({ clusterId: 0, kind: "STOPPED" });

    await AlertService.deployed([0]);

    expect(active()).toEqual([
      { clusterId: 1, kind: "DEPLOY_FAILED" },
      { clusterId: 0, kind: "STOPPED" },
    ]);
  });
});

describe("shards recommended by Discord", () => {
  const messages = () =>
    alerts
      .filter(({ resolvedAt }) => resolvedAt === null)
      .map(({ clusterId, kind, message }) => ({ clusterId, kind, message }));

  it("raises one alert about the bot when Discord recommends more shards than it runs", async () => {
    await AlertService.shardsRecommended(4);
    await AlertService.shardsRecommended(4);

    expect(messages()).toEqual([
      {
        clusterId: null,
        kind: "MORE_SHARDS_RECOMMENDED",
        message: "Discord recommends 4 shards, the bot runs 2",
      },
    ]);
    expect(AlertWebhookService.alertRaised).toHaveBeenCalledOnce();
  });

  it("updates the message of the active alert when the recommendation changes", async () => {
    await AlertService.shardsRecommended(4);
    await AlertService.shardsRecommended(6);

    expect(messages()).toEqual([
      expect.objectContaining({ message: "Discord recommends 6 shards, the bot runs 2" }),
    ]);
    expect(alerts).toHaveLength(1);
  });

  it("resolves the alert once the bot runs as many shards as recommended", async () => {
    await AlertService.shardsRecommended(4);
    vi.mocked(BotRepository.findFirst).mockResolvedValue({ id: "bot", totalShards: 4 });

    await AlertService.shardsRecommended(4);

    expect(messages()).toEqual([]);
    expect(AlertWebhookService.alertResolved).toHaveBeenCalledWith(
      "bot",
      expect.objectContaining({ kind: "MORE_SHARDS_RECOMMENDED", resolvedAt: new Date() }),
    );
  });

  it("raises nothing when Discord recommends as many shards or fewer", async () => {
    await AlertService.shardsRecommended(2);
    await AlertService.shardsRecommended(1);

    expect(alerts).toEqual([]);
  });

  it("raises nothing while the bot runs no shard yet", async () => {
    vi.mocked(BotRepository.findFirst).mockResolvedValue({ id: "bot", totalShards: 0 });

    await AlertService.shardsRecommended(4);

    expect(alerts).toEqual([]);
  });

  it("does nothing before a bot is registered", async () => {
    vi.mocked(BotRepository.findFirst).mockResolvedValue(null);

    await AlertService.shardsRecommended(4);

    expect(AlertRepository.findFirstActiveByKind).not.toHaveBeenCalled();
  });
});

describe("AlertService logs", () => {
  const log = { content: "Error: boom", stream: "STDERR" as const, timestamp: "2026-01-01" };
  const keptLogs = () => vi.mocked(AlertRepository.create).mock.calls.map(([, logs]) => logs);

  it("keeps the last lines of the cluster with the alert", async () => {
    givenClusters([{ id: 0 }]);
    vi.mocked(DockerService.containerLogs).mockResolvedValue([log]);

    await AlertService.handle(event("die", 0));

    expect(DockerService.containerLogs).toHaveBeenCalledWith(
      "container-0",
      expect.objectContaining({ tail: 50, follow: false }),
    );
    expect(keptLogs()).toEqual([[log]]);
  });

  it("cuts the long lines and drops the characters PostgreSQL refuses", async () => {
    vi.mocked(DockerService.containerLogs).mockResolvedValue([
      { ...log, content: `\0${"a".repeat(2_000)}` },
    ]);

    expect(await AlertService.lastLogs("container-0")).toEqual([
      { ...log, content: "a".repeat(1_000) },
    ]);
  });

  it("raises the alert without logs when Docker cannot read them", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    givenClusters([{ id: 0 }]);
    vi.mocked(DockerService.containerLogs).mockRejectedValue(new Error("no such container"));

    await AlertService.handle(event("die", 0));

    expect(keptLogs()).toEqual([[]]);
  });

  it("answers 404 when no logs were kept", async () => {
    vi.mocked(AlertRepository.findLogs).mockResolvedValue(null);

    await expect(AlertService.getLogs("alert-0")).rejects.toMatchObject({ status: 404 });
  });
});

describe("AlertService.restartsExhausted", () => {
  const message = "Keeps stopping, HallMaster gave up after 5 restarts";

  it("updates the crash loop already raised", async () => {
    givenAlert({ clusterId: 0, kind: "CRASH_LOOP" });

    await AlertService.restartsExhausted(0, 5);

    expect(alerts).toEqual([expect.objectContaining({ kind: "CRASH_LOOP", message })]);
  });

  it("raises a crash loop when the cluster has none", async () => {
    await AlertService.restartsExhausted(0, 5);

    expect(alerts).toEqual([
      expect.objectContaining({ clusterId: 0, kind: "CRASH_LOOP", message }),
    ]);
  });
});
