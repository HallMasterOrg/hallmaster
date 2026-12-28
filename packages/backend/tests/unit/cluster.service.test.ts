import { createHash } from "node:crypto";
import { Readable } from "node:stream";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import BotRepository from "#repositories/bot.repository";
import ClusterRepository from "#repositories/cluster.repository";
import ContainerImageRepository from "#repositories/container-image.repository";
import EnvironmentVariableRepository from "#repositories/environment-variable.repository";
import ActivityService from "#services/activity.service";
import AlertService from "#services/alert.service";
import ClusterOperationService from "#services/cluster-operation.service";
import ClusterService from "#services/cluster.service";
import DockerService from "#services/docker.service";
import ProxyService from "#services/proxy.service";

vi.mock("#lib/env", () => ({
  default: { CLUSTER_READY_DELAY_SECONDS: 10, CLUSTER_READY_TIMEOUT_SECONDS: 300 },
}));

vi.mock("#services/activity.service", () => ({
  default: { recordBySystem: vi.fn() },
}));

vi.mock("#services/alert.service", () => ({
  default: {
    deployed: vi.fn(),
    deploymentFailed: vi.fn(),
    lastLogs: vi.fn(),
  },
}));

vi.mock("#repositories/bot.repository", () => ({
  default: {
    findFirstId: vi.fn(),
    findFirstIdAndToken: vi.fn(),
    findFirstIdContainerImageTotalShardsAndToken: vi.fn(),
    findFirstIdTokenAndTotalShards: vi.fn(),
    updateTotalShards: vi.fn(),
  },
}));

vi.mock("#repositories/cluster.repository", () => ({
  default: {
    create: vi.fn(),
    deleteManyById: vi.fn(),
    findFirstContainerIdById: vi.fn(),
    findFirstWithContainerIdById: vi.fn(),
    findMany: vi.fn(),
    findManyId: vi.fn(),
    findManyIdAndContainerId: vi.fn(),
    findManyWithContainerId: vi.fn(),
    updateContainerIdById: vi.fn(),
    updateDesiredStatusById: vi.fn(),
    updateManyDesiredStatusById: vi.fn(),
  },
}));

vi.mock("#repositories/container-image.repository", () => ({
  default: {
    findFirst: vi.fn(),
    findFirstReadiness: vi.fn(),
    updateTag: vi.fn(),
  },
}));

vi.mock("#repositories/environment-variable.repository", () => ({
  default: {
    findMany: vi.fn(),
  },
}));

vi.mock("#services/docker.service", () => ({
  default: {
    containerLabels: vi.fn(),
    containerLogs: vi.fn(),
    containerStates: vi.fn(),
    containerStats: vi.fn(),
    connectNetwork: vi.fn(),
    create: vi.fn(),
    ensureImage: vi.fn(),
    findContainerId: vi.fn(),
    imageLabelNames: vi.fn(),
    removeContainer: vi.fn(),
    renameContainer: vi.fn(),
    restartContainer: vi.fn(),
    startContainer: vi.fn(),
    stopContainer: vi.fn(),
    streamContainerLogs: vi.fn(),
    waitUntilReady: vi.fn(),
  },
}));

vi.mock("#services/network.service", () => ({ default: { ensureAvailable: vi.fn() } }));

vi.mock("#services/proxy.service", () => ({
  PROXIED_LABEL: "dev.hallmaster.proxied",
  PROXY_VARIABLE: "DISCORD_API_URL",
  default: { routing: vi.fn() },
}));

const containerImage = {
  serverName: "docker.io",
  image: "library/alpine",
  tag: "latest",
  username: null,
  password: null,
  memoryLimitMb: null,
  cpuLimit: null,
  healthcheckCommand: null,
  healthcheckStartPeriodSeconds: 60,
  networks: [],
};

const LOGS = [{ content: "Error: boom", stream: "STDERR" as const }];

const CREATED_AT = new Date("2026-09-01T00:00:00Z");
const STOPPED_AT = new Date("2026-12-01T00:00:00Z");

type ObservedCluster = {
  id: number;
  desiredStatus: "RUNNING" | "STOPPED";
  containerState?: string;
};

function givenClusters(clusters: ObservedCluster[]) {
  vi.mocked(ClusterRepository.findManyWithContainerId).mockResolvedValue(
    clusters.map(({ id, desiredStatus }) => ({
      id,
      shardIds: [id],
      desiredStatus,
      containerId: `container-${id}`,
    })),
  );
  vi.mocked(DockerService.containerStates).mockResolvedValue(
    new Map(
      clusters.flatMap(({ id, containerState }) =>
        containerState === undefined ? [] : [[`container-${id}`, containerState] as const],
      ),
    ),
  );
  vi.mocked(ClusterRepository.findFirstContainerIdById).mockImplementation((id) =>
    Promise.resolve(
      clusters.some((cluster) => cluster.id === id) ? { containerId: `container-${id}` } : null,
    ),
  );
  vi.mocked(ClusterRepository.findFirstWithContainerIdById).mockImplementation((id) => {
    const cluster = clusters.find((cluster) => cluster.id === id);

    return Promise.resolve(
      cluster === undefined
        ? null
        : {
            id,
            shardIds: [id],
            desiredStatus: cluster.desiredStatus,
            containerId: `container-${id}`,
          },
    );
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(ProxyService.routing).mockResolvedValue(null);
  vi.mocked(DockerService.imageLabelNames).mockResolvedValue([]);
  vi.mocked(AlertService.deployed).mockResolvedValue(undefined);
  vi.mocked(AlertService.deploymentFailed).mockResolvedValue(undefined);
  vi.mocked(AlertService.lastLogs).mockResolvedValue(LOGS);
});

afterEach(async () => {
  await ClusterOperationService.idle();
});

describe("cluster status", () => {
  it.each([
    ["RUNNING", "running", "RUNNING"],
    ["STOPPED", "running", "RUNNING"],
    ["RUNNING", "restarting", "STARTING"],
    ["RUNNING", "exited", "ERROR"],
    ["STOPPED", "exited", "STOPPED"],
    ["STOPPED", "created", "STOPPED"],
    ["RUNNING", undefined, "ERROR"],
    ["STOPPED", undefined, "ERROR"],
  ] as const)(
    "reports a cluster desired %s with a %s container as %s",
    async (desiredStatus, containerState, expected) => {
      givenClusters([{ id: 0, desiredStatus, containerState }]);

      const [cluster] = await ClusterService.getAll();

      expect(cluster.status).toBe(expected);
    },
  );

  it("reports STARTING while a start is in progress", async () => {
    givenClusters([{ id: 0, desiredStatus: "STOPPED", containerState: "exited" }]);
    let finishStart = () => {};
    vi.mocked(DockerService.startContainer).mockReturnValue(
      new Promise((resolve) => {
        finishStart = () => resolve(undefined);
      }),
    );

    const start = ClusterService.start(0);
    await vi.waitFor(() => expect(DockerService.startContainer).toHaveBeenCalled());

    expect((await ClusterService.get(0)).status).toBe("STARTING");

    givenClusters([{ id: 0, desiredStatus: "RUNNING", containerState: "running" }]);
    finishStart();

    expect((await start).status).toBe("RUNNING");
    expect(ClusterRepository.updateDesiredStatusById).toHaveBeenCalledWith("RUNNING", 0);
  });

  it("rejects stats of a cluster that is not running", async () => {
    givenClusters([{ id: 0, desiredStatus: "RUNNING", containerState: "exited" }]);

    await expect(ClusterService.stats(0)).rejects.toMatchObject({ status: 400 });
  });

  it("rejects an unknown cluster", async () => {
    givenClusters([]);

    await expect(ClusterService.get(42)).rejects.toMatchObject({ status: 404 });
  });
});

describe("cluster actions on every cluster", () => {
  it("reports which clusters succeeded and which failed", async () => {
    givenClusters([
      { id: 0, desiredStatus: "RUNNING", containerState: "running" },
      { id: 1, desiredStatus: "RUNNING", containerState: "running" },
    ]);
    vi.mocked(ClusterRepository.findManyId).mockResolvedValue([{ id: 0 }, { id: 1 }]);
    vi.mocked(DockerService.startContainer).mockImplementation((containerId) =>
      containerId === "container-1"
        ? Promise.reject(new Error("No such container"))
        : Promise.resolve(),
    );

    const result = await ClusterService.runActionOnAll("start");

    expect(result).toEqual({
      succeeded: [0],
      failed: [{ id: 1, reason: "No such container" }],
    });
  });

  it("keeps the reason of a failure that is not an Error", async () => {
    givenClusters([{ id: 0, desiredStatus: "RUNNING", containerState: "running" }]);
    vi.mocked(ClusterRepository.findManyId).mockResolvedValue([{ id: 0 }]);
    vi.mocked(DockerService.restartContainer).mockRejectedValue("socket closed");

    const result = await ClusterService.runActionOnAll("restart");

    expect(result).toEqual({ succeeded: [], failed: [{ id: 0, reason: "socket closed" }] });
  });
});

describe("cluster whose container was removed", () => {
  beforeEach(() => {
    givenClusters([{ id: 0, desiredStatus: "RUNNING" }]);
    vi.mocked(BotRepository.findFirstIdContainerImageTotalShardsAndToken).mockResolvedValue({
      id: "bot",
      token: "token",
      totalShards: 2,
      containerImage: {
        serverName: "docker.io",
        image: "library/alpine",
        tag: "latest",
        username: null,
        password: null,
        memoryLimitMb: null,
        cpuLimit: null,
        healthcheckCommand: null,
        healthcheckStartPeriodSeconds: 60,
        networks: [],
      },
    });
    vi.mocked(EnvironmentVariableRepository.findMany).mockResolvedValue([
      { key: "LOG_LEVEL", value: "info" },
    ]);
    vi.mocked(DockerService.create).mockResolvedValue({ Id: "new-0", Warnings: [] });
  });

  it("recreates the container before starting it", async () => {
    await ClusterService.start(0);

    expect(DockerService.ensureImage).toHaveBeenCalledWith(
      expect.objectContaining({ image: "library/alpine" }),
    );
    expect(DockerService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        Image: "docker.io/library/alpine:latest",
        Env: ["LOG_LEVEL=info", "DISCORD_BOT_TOKEN=token", "TOTAL_SHARDS=2", "SHARD_ID_LIST=0"],
      }),
      "bot-0",
    );
    expect(ClusterRepository.updateContainerIdById).toHaveBeenCalledWith("new-0", 0);
    expect(DockerService.startContainer).toHaveBeenCalledWith("new-0");
  });

  it("blanks the labels of the image and restricts the container", async () => {
    vi.mocked(DockerService.imageLabelNames).mockResolvedValue([
      "traefik.enable",
      "dev.hallmaster.cluster",
    ]);

    await ClusterService.start(0);

    const [[{ Labels, HostConfig }]] = vi.mocked(DockerService.create).mock.calls;
    expect(Labels).toMatchObject({ "traefik.enable": "", "dev.hallmaster.cluster": "0" });
    expect(HostConfig).toMatchObject({
      CapDrop: expect.arrayContaining(["NET_RAW"]),
      SecurityOpt: ["no-new-privileges"],
    });
  });

  it("recreates the container before restarting it", async () => {
    await ClusterService.restart(0);

    expect(DockerService.restartContainer).toHaveBeenCalledWith("new-0");
  });

  it("starts an existing container without recreating it", async () => {
    givenClusters([{ id: 0, desiredStatus: "RUNNING", containerState: "exited" }]);

    await ClusterService.start(0);

    expect(DockerService.create).not.toHaveBeenCalled();
    expect(DockerService.startContainer).toHaveBeenCalledWith("container-0");
  });

  it("refuses to recreate it without a container image", async () => {
    vi.mocked(BotRepository.findFirstIdContainerImageTotalShardsAndToken).mockResolvedValue({
      id: "bot",
      token: "token",
      totalShards: 2,
      containerImage: null,
    });

    await expect(ClusterService.start(0)).rejects.toMatchObject({
      status: 404,
      message: "Container image not found",
    });
    expect(DockerService.create).not.toHaveBeenCalled();
    expect(ClusterRepository.updateDesiredStatusById).not.toHaveBeenCalled();
  });
});

describe("unknown cluster", () => {
  beforeEach(() => {
    givenClusters([]);
  });

  it.each([
    ["read its logs", () => ClusterService.logs(7, { tail: "all" })],
    ["stream its logs", () => ClusterService.streamLogs(7, new AbortController().signal)],
    ["start it", () => ClusterService.start(7)],
    ["stop it", () => ClusterService.stop(7)],
    ["restart it", () => ClusterService.restart(7)],
  ])("refuses to %s", async (_case, action) => {
    await expect(action()).rejects.toMatchObject({ status: 404, message: "Cluster 7 not found" });
    expect(ClusterRepository.updateDesiredStatusById).not.toHaveBeenCalled();
  });
});

describe("log stream", () => {
  const line = (content: string, timestamp: string) => ({ content, stream: "STDOUT", timestamp });

  it("follows the cluster into its next container without repeating a line", async () => {
    vi.useFakeTimers();
    const last = line("bye", "2026-12-01T00:00:01.5Z");
    const next = line("hello", "2026-12-01T00:00:01.9Z");
    vi.mocked(ClusterRepository.findFirstContainerIdById)
      .mockResolvedValueOnce({ containerId: "old" })
      .mockResolvedValueOnce({ containerId: "old" })
      .mockResolvedValueOnce({ containerId: "new" })
      .mockResolvedValueOnce(null);
    vi.mocked(DockerService.containerStates)
      .mockResolvedValueOnce(new Map([["old", "exited"]]))
      .mockResolvedValueOnce(new Map([["new", "running"]]));
    vi.mocked(DockerService.streamContainerLogs)
      .mockResolvedValueOnce(Readable.from([last]))
      .mockResolvedValueOnce(Readable.from([last, next]));

    const received = (async () => {
      const logs = [];
      for await (const log of await ClusterService.streamLogs(0, new AbortController().signal)) {
        logs.push(log);
      }

      return logs;
    })();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(await received).toEqual([last, next]);
    expect(DockerService.streamContainerLogs).toHaveBeenLastCalledWith(
      "new",
      expect.objectContaining({ since: Date.parse("2026-12-01T00:00:01Z") / 1000 }),
    );
    vi.useRealTimers();
  });

  it("stops once nobody listens", async () => {
    const controller = new AbortController();
    vi.mocked(ClusterRepository.findFirstContainerIdById).mockResolvedValue({ containerId: "old" });
    vi.mocked(DockerService.streamContainerLogs).mockResolvedValueOnce(Readable.from([]));

    const logs = await ClusterService.streamLogs(0, controller.signal);
    const next = logs.next();
    controller.abort();

    await expect(next).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("stats of every cluster", () => {
  it("leaves out stopped clusters and the ones whose stats can't be read", async () => {
    const stats = {
      cpuPercentage: 1,
      memory: { usage: 10, percentage: 1 },
      network: [],
    };
    givenClusters([
      { id: 0, desiredStatus: "RUNNING", containerState: "running" },
      { id: 1, desiredStatus: "RUNNING", containerState: "running" },
      { id: 2, desiredStatus: "STOPPED", containerState: "exited" },
    ]);
    vi.mocked(DockerService.containerStats).mockImplementation((containerId) =>
      containerId === "container-1" ? Promise.reject(new Error("gone")) : Promise.resolve(stats),
    );

    expect(await ClusterService.getAllStats()).toEqual({ 0: stats });
    expect(DockerService.containerStats).toHaveBeenCalledTimes(2);
  });
});

describe("cluster logs", () => {
  it("sends time bounds to docker in seconds", async () => {
    givenClusters([{ id: 0, desiredStatus: "RUNNING", containerState: "running" }]);

    await ClusterService.logs(0, {
      since: new Date("2026-01-01T00:00:00.400Z"),
      until: new Date("2026-01-01T00:01:00.400Z"),
      tail: "all",
    });

    expect(DockerService.containerLogs).toHaveBeenCalledWith(
      "container-0",
      expect.objectContaining({ since: 1767225600, until: 1767225661 }),
    );
  });
});

describe("cluster layout update", () => {
  beforeEach(() => {
    vi.mocked(BotRepository.findFirstIdTokenAndTotalShards).mockResolvedValue({
      id: "bot",
      token: "token",
      totalShards: 2,
    });
    vi.mocked(BotRepository.updateTotalShards).mockImplementation(({ totalShards }) =>
      Promise.resolve({ id: "bot", totalShards }),
    );
    vi.mocked(ContainerImageRepository.findFirst).mockResolvedValue(containerImage);
    vi.mocked(EnvironmentVariableRepository.findMany).mockResolvedValue([]);
    vi.mocked(DockerService.create).mockImplementation((_body, name) =>
      Promise.resolve({ Id: `container-${name}`, Warnings: [] }),
    );
    vi.mocked(ClusterRepository.findMany).mockResolvedValue([
      {
        id: 0,
        shardIds: [0],
        desiredStatus: "STOPPED",
        createdAt: CREATED_AT,
        stoppedAt: STOPPED_AT,
      },
      { id: 1, shardIds: [1], desiredStatus: "RUNNING", createdAt: CREATED_AT, stoppedAt: null },
    ]);
    vi.mocked(ClusterRepository.findManyIdAndContainerId).mockResolvedValue([
      { id: 0, containerId: "old-0" },
      { id: 1, containerId: "old-1" },
    ]);
    givenClusters([]);
  });

  it.each([
    ["an empty cluster", [{ shardIds: [] }]],
    [
      "a duplicated cluster",
      [
        { id: 0, shardIds: [0] },
        { id: 0, shardIds: [1] },
      ],
    ],
    ["an unknown cluster", [{ id: 7, shardIds: [0] }]],
    ["non-contiguous shards", [{ shardIds: [0] }, { shardIds: [2] }]],
  ])("rejects %s", async (_case, layout) => {
    await expect(ClusterService.updateAll(layout)).rejects.toMatchObject({ status: 400 });
    expect(DockerService.stopContainer).not.toHaveBeenCalled();
  });

  it("keeps stopped clusters stopped and starts the others", async () => {
    await ClusterService.updateAll([{ id: 0, shardIds: [0] }, { shardIds: [1, 2] }]);
    await ClusterOperationService.idle();

    expect(ClusterRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: 0, desiredStatus: "STOPPED", shardIds: [0] }),
    );
    expect(ClusterRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, desiredStatus: "RUNNING", shardIds: [1, 2] }),
    );
    expect(DockerService.startContainer).toHaveBeenCalledTimes(1);
    expect(DockerService.startContainer).toHaveBeenCalledWith("container-bot-1");
  });

  it("keeps when the kept clusters were created and stopped", async () => {
    await ClusterService.updateAll([{ id: 0, shardIds: [0] }, { shardIds: [1, 2] }]);

    expect(ClusterRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: 0, createdAt: CREATED_AT, stoppedAt: STOPPED_AT }),
    );
    expect(ClusterRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, createdAt: CREATED_AT, stoppedAt: null }),
    );
  });

  it("stores the total number of shards", async () => {
    await ClusterService.updateAll([{ shardIds: [0, 1] }, { shardIds: [2] }]);

    expect(BotRepository.updateTotalShards).toHaveBeenCalledWith({ totalShards: 3 });
    expect(DockerService.create).toHaveBeenCalledWith(
      expect.objectContaining({ Env: expect.arrayContaining(["TOTAL_SHARDS=3"]) }),
      "bot-0",
    );
  });

  it("adds the environment variables without overriding HallMaster's", async () => {
    vi.mocked(EnvironmentVariableRepository.findMany).mockResolvedValue([
      { key: "DATABASE_URL", value: "postgres://bot" },
      { key: "GREETING", value: "a=b c" },
    ]);

    await ClusterService.updateAll([{ shardIds: [0] }, { shardIds: [1] }]);

    for (const name of ["bot-0", "bot-1"]) {
      expect(DockerService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          Env: [
            "DATABASE_URL=postgres://bot",
            "GREETING=a=b c",
            "DISCORD_BOT_TOKEN=token",
            "TOTAL_SHARDS=2",
            expect.stringMatching(/^SHARD_ID_LIST=/),
          ],
        }),
        name,
      );
    }
  });

  it("sends the clusters through the proxy when it is on", async () => {
    vi.mocked(ProxyService.routing).mockResolvedValue({
      url: "http://hallmaster-proxy:8080/api",
      network: "hallmaster-proxy",
    });

    await ClusterService.updateAll([{ shardIds: [0] }]);

    expect(DockerService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        Env: expect.arrayContaining(["DISCORD_API_URL=http://hallmaster-proxy:8080/api"]),
        Labels: expect.objectContaining({ "dev.hallmaster.proxied": "true" }),
        HostConfig: expect.objectContaining({ NetworkMode: "hallmaster-proxy" }),
      }),
      "bot-0",
    );
  });

  it("leaves the clusters on the default network when the proxy is off", async () => {
    await ClusterService.updateAll([{ shardIds: [0] }]);

    const [[body]] = vi.mocked(DockerService.create).mock.calls;
    expect(body.HostConfig).not.toHaveProperty("NetworkMode");
    expect(body.Labels).not.toHaveProperty("dev.hallmaster.proxied");
    expect(body.Env).not.toContainEqual(expect.stringMatching(/^DISCORD_API_URL=/));
  });

  it("refuses a layout when no bot is registered", async () => {
    vi.mocked(BotRepository.findFirstIdTokenAndTotalShards).mockResolvedValue(null);

    await expect(ClusterService.updateAll([{ shardIds: [0] }])).rejects.toMatchObject({
      status: 404,
      message: "Bot not found",
    });
    expect(DockerService.stopContainer).not.toHaveBeenCalled();
  });

  it("refuses a layout when no container image is registered", async () => {
    vi.mocked(ContainerImageRepository.findFirst).mockResolvedValue(null);

    await expect(ClusterService.updateAll([{ shardIds: [0] }])).rejects.toMatchObject({
      status: 404,
      message: "Container image not found",
    });
    expect(DockerService.stopContainer).not.toHaveBeenCalled();
  });

  it("stops before creating clusters when the bot disappears", async () => {
    vi.mocked(BotRepository.updateTotalShards).mockResolvedValue(null);

    await expect(ClusterService.updateAll([{ shardIds: [0] }])).rejects.toMatchObject({
      status: 404,
    });
    expect(DockerService.create).not.toHaveBeenCalled();
  });

  it("leaves the current clusters untouched when the image is unavailable", async () => {
    vi.mocked(DockerService.ensureImage).mockRejectedValue(new Error("pull access denied"));

    await expect(ClusterService.updateAll([{ shardIds: [0] }])).rejects.toThrow(
      "pull access denied",
    );
    expect(DockerService.stopContainer).not.toHaveBeenCalled();
    expect(DockerService.removeContainer).not.toHaveBeenCalled();
  });

  it("starts the clusters one by one, each once the previous one is ready", async () => {
    vi.mocked(ClusterRepository.findMany).mockResolvedValue([]);
    await ClusterService.updateAll([{ shardIds: [0] }, { shardIds: [1] }, { shardIds: [2] }]);
    await ClusterOperationService.idle();

    const calls = [
      ...vi
        .mocked(DockerService.startContainer)
        .mock.invocationCallOrder.map((order, index) => [
          order,
          `start ${vi.mocked(DockerService.startContainer).mock.calls[index][0]}`,
        ]),
      ...vi
        .mocked(DockerService.waitUntilReady)
        .mock.invocationCallOrder.map((order, index) => [
          order,
          `ready ${vi.mocked(DockerService.waitUntilReady).mock.calls[index][0]}`,
        ]),
    ].sort(([a], [b]) => Number(a) - Number(b));

    expect(calls.map(([, call]) => call)).toEqual([
      "start container-bot-0",
      "ready container-bot-0",
      "start container-bot-1",
      "ready container-bot-1",
      "start container-bot-2",
      "ready container-bot-2",
    ]);
    expect(DockerService.waitUntilReady).toHaveBeenCalledWith("container-bot-0", {
      delayMs: 10_000,
      timeoutMs: 300_000,
    });
  });

  it("reports the cluster being started and the ones waiting for their turn", async () => {
    vi.mocked(ClusterRepository.findMany).mockResolvedValue([]);
    let ready = () => {};
    vi.mocked(DockerService.waitUntilReady).mockReturnValueOnce(
      new Promise((resolve) => (ready = () => resolve(undefined))),
    );
    vi.mocked(DockerService.containerStates).mockResolvedValue(new Map());
    vi.mocked(ClusterRepository.findManyWithContainerId).mockResolvedValue([
      { id: 0, shardIds: [0], desiredStatus: "RUNNING", containerId: "container-bot-0" },
      { id: 1, shardIds: [1], desiredStatus: "RUNNING", containerId: "container-bot-1" },
    ]);

    const clusters = await ClusterService.updateAll([{ shardIds: [0] }, { shardIds: [1] }]);
    ready();

    expect(clusters.map(({ status }) => status)).toEqual(["STARTING", "WAITING"]);
  });

  it("raises an alert for a cluster that is not ready and goes on with the next one", async () => {
    vi.mocked(ClusterRepository.findMany).mockResolvedValue([]);
    vi.mocked(DockerService.waitUntilReady).mockRejectedValueOnce(
      new Error("the container exited with code 1"),
    );

    await ClusterService.updateAll([{ shardIds: [0] }, { shardIds: [1] }]);
    await ClusterOperationService.idle();

    expect(AlertService.deploymentFailed).toHaveBeenCalledWith(
      0,
      "Did not start: the container exited with code 1",
      LOGS,
    );
    expect(DockerService.startContainer).toHaveBeenCalledWith("container-bot-1");
    expect(AlertService.deployed).toHaveBeenCalledWith([1]);
  });

  it("refuses a layout while the clusters are being started", async () => {
    vi.mocked(ClusterRepository.findMany).mockResolvedValue([]);
    let ready = () => {};
    vi.mocked(DockerService.waitUntilReady).mockReturnValueOnce(
      new Promise((resolve) => (ready = () => resolve(undefined))),
    );

    await ClusterService.updateAll([{ shardIds: [0] }]);
    givenClusters([{ id: 0, desiredStatus: "RUNNING" }]);

    await expect(ClusterService.updateAll([{ shardIds: [0] }])).rejects.toMatchObject({
      status: 409,
    });
    await expect(ClusterService.stop(0)).rejects.toMatchObject({
      status: 409,
      message: "The clusters are being updated, retry once it is done",
    });
    ready();
  });

  it("refuses a layout while an action runs on a cluster", async () => {
    let finish = () => {};
    const action = ClusterOperationService.run(
      [1],
      () => new Promise<void>((resolve) => (finish = resolve)),
    );

    await expect(ClusterService.updateAll([{ shardIds: [0] }])).rejects.toMatchObject({
      status: 409,
      message: "Another operation is running on the clusters, retry once it is done",
    });
    finish();
    await action;
    expect(DockerService.stopContainer).not.toHaveBeenCalled();
  });
});

describe("outdated clusters", () => {
  beforeEach(() => {
    vi.mocked(BotRepository.findFirstIdAndToken).mockResolvedValue({ id: "bot", token: "token" });
    vi.mocked(ContainerImageRepository.findFirst).mockResolvedValue(containerImage);
    vi.mocked(EnvironmentVariableRepository.findMany).mockResolvedValue([]);
    vi.mocked(DockerService.create).mockResolvedValue({ Id: "container-0", Warnings: [] });
    vi.mocked(BotRepository.findFirstIdTokenAndTotalShards).mockResolvedValue({
      id: "bot",
      token: "token",
      totalShards: 1,
    });
    vi.mocked(BotRepository.updateTotalShards).mockResolvedValue({ id: "bot", totalShards: 1 });
    vi.mocked(ClusterRepository.findMany).mockResolvedValue([]);
    vi.mocked(ClusterRepository.findManyIdAndContainerId).mockResolvedValue([]);
  });

  async function deployedLabels() {
    givenClusters([]);
    await ClusterService.updateAll([{ shardIds: [0] }]);
    const [[{ Labels }]] = vi.mocked(DockerService.create).mock.calls;
    givenClusters([{ id: 0, desiredStatus: "RUNNING", containerState: "running" }]);
    vi.mocked(DockerService.containerLabels).mockResolvedValue(new Map([["container-0", Labels!]]));
  }

  it("keeps the clusters deployed before the proxy existed up to date", async () => {
    const deployment = createHash("sha256")
      .update(JSON.stringify(["token", "docker.io/library/alpine:latest", []]))
      .digest("hex");
    givenClusters([{ id: 0, desiredStatus: "RUNNING", containerState: "running" }]);
    vi.mocked(DockerService.containerLabels).mockResolvedValue(
      new Map([["container-0", { "dev.hallmaster.deployment": deployment }]]),
    );

    await expect(ClusterService.getOutdated()).resolves.toEqual([]);
  });

  it("marks the clusters outdated when the proxy is turned on", async () => {
    await deployedLabels();
    vi.mocked(ProxyService.routing).mockResolvedValue({
      url: "http://hallmaster-proxy:8080/api",
      network: "hallmaster-proxy",
    });

    await expect(ClusterService.getOutdated()).resolves.toEqual([0]);
  });
});

describe("cluster redeploy", () => {
  let containers: Map<string, string>;

  function clusters(...desiredStatuses: ("RUNNING" | "STOPPED")[]) {
    return desiredStatuses.map((desiredStatus, id) => ({
      id,
      shardIds: [id],
      desiredStatus,
      containerId: `old-${id}`,
    }));
  }

  beforeEach(() => {
    containers = new Map([
      ["bot-0", "old-0"],
      ["bot-1", "old-1"],
      ["bot-2", "old-2"],
    ]);
    vi.mocked(BotRepository.findFirstIdTokenAndTotalShards).mockResolvedValue({
      id: "bot",
      token: "token",
      totalShards: 3,
    });
    vi.mocked(ContainerImageRepository.findFirst).mockResolvedValue(containerImage);
    vi.mocked(EnvironmentVariableRepository.findMany).mockResolvedValue([]);
    vi.mocked(ClusterRepository.findManyWithContainerId).mockResolvedValue(
      clusters("RUNNING", "STOPPED", "RUNNING"),
    );
    vi.mocked(DockerService.containerStates).mockResolvedValue(new Map());
    vi.mocked(DockerService.findContainerId).mockImplementation((nameOrId) =>
      Promise.resolve(
        containers.get(nameOrId) ??
          ([...containers.values()].includes(nameOrId) ? nameOrId : undefined),
      ),
    );
    vi.mocked(DockerService.renameContainer).mockImplementation((id, name) => {
      for (const [current, containerId] of containers) {
        if (containerId === id) containers.delete(current);
      }
      containers.set(name, id);
      return Promise.resolve();
    });
    vi.mocked(DockerService.create).mockImplementation((_body, name) => {
      containers.set(name!, `new-${name}`);
      return Promise.resolve({ Id: `new-${name}`, Warnings: [] });
    });
    vi.mocked(DockerService.removeContainer).mockImplementation((id) => {
      for (const [name, containerId] of containers) {
        if (containerId === id) containers.delete(name);
      }
      return Promise.resolve(undefined);
    });
  });

  it("replaces the clusters one by one, then removes the previous containers", async () => {
    const { finished } = await ClusterService.redeploy();

    await expect(finished).resolves.toEqual({ failure: null });
    expect(DockerService.stopContainer).toHaveBeenCalledWith("old-0");
    expect(ClusterRepository.updateContainerIdById).toHaveBeenCalledWith("new-bot-0", 0);
    expect(ClusterRepository.updateContainerIdById).toHaveBeenCalledWith("new-bot-1", 1);
    expect(ClusterRepository.updateContainerIdById).toHaveBeenCalledWith("new-bot-2", 2);
    expect(DockerService.startContainer).toHaveBeenCalledTimes(2);
    expect(DockerService.startContainer).not.toHaveBeenCalledWith("new-bot-1");
    expect(DockerService.waitUntilReady).toHaveBeenCalledTimes(2);
    expect(
      vi.mocked(DockerService.waitUntilReady).mock.invocationCallOrder[0] <
        vi.mocked(DockerService.stopContainer).mock.invocationCallOrder[1],
    ).toBe(true);
    expect(Object.fromEntries(containers)).toEqual({
      "bot-0": "new-bot-0",
      "bot-1": "new-bot-1",
      "bot-2": "new-bot-2",
    });
    expect(ContainerImageRepository.updateTag).not.toHaveBeenCalled();
    expect(AlertService.deployed).toHaveBeenCalledWith([0, 1, 2]);
    expect(ActivityService.recordBySystem).not.toHaveBeenCalled();
  });

  it("saves the deployed tag once every cluster runs it", async () => {
    const { deployed, finished } = await ClusterService.redeploy("2.0");

    expect(deployed).toEqual({
      botId: "bot",
      serverName: "docker.io",
      image: "library/alpine",
      tag: "2.0",
    });
    await expect(finished).resolves.toEqual({ failure: null });
    expect(DockerService.create).toHaveBeenCalledWith(
      expect.objectContaining({ Image: "docker.io/library/alpine:2.0" }),
      "bot-0",
    );
    expect(ContainerImageRepository.updateTag).toHaveBeenCalledWith("2.0");
  });

  it("brings every cluster back to its previous container when one is not ready", async () => {
    vi.mocked(DockerService.waitUntilReady)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("the container exited with code 1"));

    const { finished } = await ClusterService.redeploy("2.0");

    await expect(finished).resolves.toEqual({
      failure:
        "Cluster 2 could not run docker.io/library/alpine:2.0, the container exited with code 1. Every cluster went back to the previous version",
      restored: true,
    });
    expect(Object.fromEntries(containers)).toEqual({
      "bot-0": "old-0",
      "bot-1": "old-1",
      "bot-2": "old-2",
    });
    expect(ClusterRepository.updateContainerIdById).toHaveBeenLastCalledWith("old-0", 0);
    expect(DockerService.startContainer).toHaveBeenCalledWith("old-2");
    expect(DockerService.startContainer).toHaveBeenCalledWith("old-0");
    expect(DockerService.startContainer).not.toHaveBeenCalledWith("old-1");
    expect(ContainerImageRepository.updateTag).not.toHaveBeenCalled();
    expect(AlertService.deploymentFailed).toHaveBeenCalledWith(
      2,
      "Could not run docker.io/library/alpine:2.0: the container exited with code 1. Every cluster went back to the previous version",
      LOGS,
    );
    expect(ActivityService.recordBySystem).toHaveBeenCalledWith({
      action: "clusters.rollback",
      details: { image: "docker.io/library/alpine:2.0", cluster: 2 },
    });
  });

  it("says when a cluster could not go back to its previous container", async () => {
    vi.mocked(DockerService.waitUntilReady)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("the container exited with code 1"));
    vi.mocked(DockerService.startContainer).mockImplementation((id) =>
      id === "old-0" ? Promise.reject(new Error("no such container")) : Promise.resolve(),
    );

    const { finished } = await ClusterService.redeploy("2.0");

    await expect(finished).resolves.toEqual({
      failure:
        "Cluster 2 could not run docker.io/library/alpine:2.0, the container exited with code 1. Some clusters could not go back to the previous version",
      restored: false,
    });
    expect(AlertService.deploymentFailed).toHaveBeenCalledWith(
      2,
      "Could not run docker.io/library/alpine:2.0: the container exited with code 1. Some clusters could not go back to the previous version",
      LOGS,
    );
  });

  it("reports the cluster being replaced and the ones waiting for their turn", async () => {
    let ready = () => {};
    vi.mocked(DockerService.waitUntilReady).mockReturnValueOnce(
      new Promise((resolve) => (ready = () => resolve(undefined))),
    );

    const { clusters, finished } = await ClusterService.redeploy();
    const start = ClusterService.start(1);
    ready();

    expect(clusters.map(({ status }) => status)).toEqual(["UPDATING", "WAITING", "WAITING"]);
    await expect(start).rejects.toMatchObject({ status: 409 });
    await finished;
    expect((await ClusterService.getAll()).map(({ status }) => status)).not.toContain("UPDATING");
  });

  it("refuses a redeploy while a cluster is busy", async () => {
    let finish = () => {};
    const stop = ClusterOperationService.run(
      [1],
      () => new Promise<void>((resolve) => (finish = resolve)),
    );

    await expect(ClusterService.redeploy()).rejects.toMatchObject({
      status: 409,
      message: "Another operation is running on the clusters, retry once it is done",
    });
    finish();
    await stop;
  });

  it("rolls back the deployment a restart interrupted", async () => {
    vi.mocked(BotRepository.findFirstId).mockResolvedValue({ id: "bot" });
    containers = new Map([
      ["bot-0", "new-bot-0"],
      ["bot-0-previous", "old-0"],
      ["bot-1-previous", "old-1"],
      ["bot-2", "old-2"],
    ]);
    vi.mocked(ClusterRepository.findManyWithContainerId).mockResolvedValue([
      { id: 0, shardIds: [0], desiredStatus: "RUNNING", containerId: "new-bot-0" },
      { id: 1, shardIds: [1], desiredStatus: "RUNNING", containerId: "old-1" },
      { id: 2, shardIds: [2], desiredStatus: "RUNNING", containerId: "old-2" },
    ]);

    await ClusterService.recover();

    expect(Object.fromEntries(containers)).toEqual({
      "bot-0": "old-0",
      "bot-1": "old-1",
      "bot-2": "old-2",
    });
    expect(ClusterRepository.updateContainerIdById).toHaveBeenCalledWith("old-0", 0);
    expect(ClusterRepository.updateContainerIdById).toHaveBeenCalledWith("old-1", 1);
    expect(DockerService.startContainer).toHaveBeenCalledWith("old-0");
    expect(DockerService.startContainer).toHaveBeenCalledWith("old-1");
    expect(ActivityService.recordBySystem).toHaveBeenCalledWith({
      action: "clusters.recover",
      details: { clusters: [0, 1] },
    });
  });

  it("records nothing when no deployment was interrupted", async () => {
    vi.mocked(BotRepository.findFirstId).mockResolvedValue({ id: "bot" });

    await ClusterService.recover();

    expect(DockerService.renameContainer).not.toHaveBeenCalled();
    expect(ActivityService.recordBySystem).not.toHaveBeenCalled();
  });
});

describe("cluster runtime", () => {
  const limited = {
    ...containerImage,
    memoryLimitMb: 512,
    cpuLimit: 1.5,
    healthcheckCommand: "test -f /tmp/healthy",
    healthcheckStartPeriodSeconds: 90,
    networks: [],
  };

  beforeEach(() => {
    vi.mocked(BotRepository.findFirstIdTokenAndTotalShards).mockResolvedValue({
      id: "bot",
      token: "token",
      totalShards: 1,
    });
    vi.mocked(BotRepository.findFirstIdAndToken).mockResolvedValue({ id: "bot", token: "token" });
    vi.mocked(EnvironmentVariableRepository.findMany).mockResolvedValue([]);
    vi.mocked(ClusterRepository.findManyWithContainerId).mockResolvedValue([
      { id: 0, shardIds: [0], desiredStatus: "RUNNING", containerId: "old-0" },
    ]);
    vi.mocked(DockerService.create).mockResolvedValue({ Id: "new-0", Warnings: [] });
    vi.mocked(DockerService.containerStates).mockResolvedValue(new Map());
  });

  it("creates the containers with the limits and the healthcheck", async () => {
    vi.mocked(ContainerImageRepository.findFirst).mockResolvedValue(limited);

    const { finished } = await ClusterService.redeploy();

    await expect(finished).resolves.toEqual({ failure: null });
    expect(DockerService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        HostConfig: expect.objectContaining({
          Memory: 512 * 1024 * 1024,
          MemorySwap: 512 * 1024 * 1024,
          NanoCpus: 1.5e9,
        }),
        Healthcheck: expect.objectContaining({
          Test: ["CMD-SHELL", "test -f /tmp/healthy"],
          StartPeriod: 90e9,
        }),
      }),
      "bot-0",
    );
  });

  it("creates the containers without limits nor healthcheck by default", async () => {
    vi.mocked(ContainerImageRepository.findFirst).mockResolvedValue(containerImage);

    const { finished } = await ClusterService.redeploy();

    await finished;
    expect(DockerService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        HostConfig: expect.not.objectContaining({ Memory: expect.anything() }),
        Healthcheck: undefined,
      }),
      "bot-0",
    );
  });

  it("waits for the clusters with the configured delay and timeout", async () => {
    vi.mocked(ContainerImageRepository.findFirst).mockResolvedValue(containerImage);
    vi.mocked(ContainerImageRepository.findFirstReadiness).mockResolvedValue({
      readyDelaySeconds: 2,
      readyTimeoutSeconds: 45,
    });

    const { finished } = await ClusterService.redeploy();

    await finished;
    expect(DockerService.waitUntilReady).toHaveBeenCalledWith("new-0", {
      delayMs: 2_000,
      timeoutMs: 45_000,
    });
  });

  it("waits with the server defaults when nothing is configured", async () => {
    vi.mocked(ContainerImageRepository.findFirst).mockResolvedValue(containerImage);
    vi.mocked(ContainerImageRepository.findFirstReadiness).mockResolvedValue(null);

    const { finished } = await ClusterService.redeploy();

    await finished;
    expect(DockerService.waitUntilReady).toHaveBeenCalledWith("new-0", {
      delayMs: 10_000,
      timeoutMs: 300_000,
    });
  });

  it("keeps the clusters deployed before healthchecks existed up to date", async () => {
    const deployment = createHash("sha256")
      .update(JSON.stringify(["token", "docker.io/library/alpine:latest", []]))
      .digest("hex");
    vi.mocked(ContainerImageRepository.findFirst).mockResolvedValue({
      ...containerImage,
      memoryLimitMb: 512,
    });
    vi.mocked(DockerService.containerLabels).mockResolvedValue(
      new Map([["old-0", { "dev.hallmaster.deployment": deployment }]]),
    );

    await expect(ClusterService.getOutdated()).resolves.toEqual([]);
  });

  it("marks the clusters outdated once the healthcheck changes", async () => {
    vi.mocked(ContainerImageRepository.findFirst).mockResolvedValue(containerImage);
    const { finished } = await ClusterService.redeploy();
    await finished;
    const [[{ Labels }]] = vi.mocked(DockerService.create).mock.calls;
    vi.mocked(DockerService.containerLabels).mockResolvedValue(new Map([["old-0", Labels!]]));

    await expect(ClusterService.getOutdated()).resolves.toEqual([]);

    vi.mocked(ContainerImageRepository.findFirst).mockResolvedValue(limited);
    await expect(ClusterService.getOutdated()).resolves.toEqual([0]);
  });
});
