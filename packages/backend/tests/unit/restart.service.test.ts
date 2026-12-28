import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ClusterRepository from "#repositories/cluster.repository";
import ContainerImageRepository from "#repositories/container-image.repository";
import ActivityService from "#services/activity.service";
import AlertService from "#services/alert.service";
import ClusterOperationService from "#services/cluster-operation.service";
import ClusterService from "#services/cluster.service";
import DockerService from "#services/docker.service";
import RestartService from "#services/restart.service";

vi.mock("#repositories/cluster.repository", () => ({
  default: { findManyWithContainerId: vi.fn() },
}));

vi.mock("#repositories/container-image.repository", () => ({
  default: { findFirstAutoRestart: vi.fn(), updateAutoRestart: vi.fn() },
}));

vi.mock("#services/activity.service", () => ({ default: { recordBySystem: vi.fn() } }));

vi.mock("#services/alert.service", () => ({ default: { restartsExhausted: vi.fn() } }));

vi.mock("#services/cluster-operation.service", () => ({ default: { isBusy: vi.fn() } }));

vi.mock("#services/cluster.service", () => ({
  default: { startStopped: vi.fn(), waitUntilReady: vi.fn() },
}));

vi.mock("#services/docker.service", () => ({
  default: { containerRun: vi.fn(), containerStates: vi.fn() },
}));

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const NOW = new Date("2026-12-28T12:00:00Z");
const cluster = {
  id: 0,
  containerId: "container-0",
  desiredStatus: "RUNNING" as const,
  shardIds: [0],
};

let run: { startedAt: Date; finishedAt: Date };

function exit(uptime: number) {
  const now = Date.now();
  run = { startedAt: new Date(now - uptime), finishedAt: new Date(now) };
}

async function checkAfter(delay: number) {
  vi.setSystemTime(Date.now() + delay);
  await RestartService.check();
}

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  vi.mocked(ContainerImageRepository.updateAutoRestart).mockResolvedValue({ autoRestart: true });
  await RestartService.updateSettings({ autoRestart: true });

  vi.mocked(ContainerImageRepository.findFirstAutoRestart).mockResolvedValue({ autoRestart: true });
  vi.mocked(ClusterRepository.findManyWithContainerId).mockResolvedValue([cluster]);
  vi.mocked(ClusterOperationService.isBusy).mockReturnValue(false);
  vi.mocked(DockerService.containerStates).mockResolvedValue(new Map([["container-0", "exited"]]));
  vi.mocked(DockerService.containerRun).mockImplementation(async () => Promise.resolve(run));
  vi.mocked(ClusterService.waitUntilReady).mockResolvedValue();
  vi.mocked(ClusterService.startStopped).mockImplementation(async () => {
    run = { ...run, startedAt: new Date() };

    return Promise.resolve(true);
  });
  exit(MINUTE);
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("RestartService.check", () => {
  it("starts a stopped cluster again after 5 seconds and records it", async () => {
    await checkAfter(4 * SECOND);
    expect(ClusterService.startStopped).not.toHaveBeenCalled();

    await checkAfter(SECOND);
    expect(ClusterService.startStopped).toHaveBeenCalledExactlyOnceWith(0);
    expect(ActivityService.recordBySystem).toHaveBeenCalledWith({
      action: "cluster.auto-restart",
      target: { id: 0 },
    });
  });

  it("starts the clusters at once after a reboot, each once the previous one is ready", async () => {
    vi.mocked(ClusterRepository.findManyWithContainerId).mockResolvedValue([
      cluster,
      { ...cluster, id: 1, containerId: "container-1" },
    ]);
    vi.mocked(DockerService.containerStates).mockResolvedValue(
      new Map([
        ["container-0", "exited"],
        ["container-1", "exited"],
      ]),
    );
    const steps: string[] = [];
    vi.mocked(ClusterService.startStopped).mockImplementation(async (id) => {
      steps.push(`start ${id}`);
      return Promise.resolve(true);
    });
    vi.mocked(ClusterService.waitUntilReady).mockImplementation(async (id) => {
      steps.push(`ready ${id}`);
      return Promise.resolve();
    });

    await checkAfter(5 * MINUTE);

    expect(steps).toEqual(["start 0", "ready container-0", "start 1", "ready container-1"]);
  });

  it("waits longer before each restart, then gives up and raises an alert once", async () => {
    const delays = [5 * SECOND, 30 * SECOND, MINUTE, 2 * MINUTE, 5 * MINUTE];

    for (const [index, delay] of delays.entries()) {
      await checkAfter(delay - 1);
      expect(ClusterService.startStopped).toHaveBeenCalledTimes(index);
      await checkAfter(1);
      expect(ClusterService.startStopped).toHaveBeenCalledTimes(index + 1);
      run = { ...run, finishedAt: new Date() };
    }

    await checkAfter(MINUTE);
    await checkAfter(60 * MINUTE);

    expect(ClusterService.startStopped).toHaveBeenCalledTimes(delays.length);
    expect(AlertService.restartsExhausted).toHaveBeenCalledExactlyOnceWith(0, 5);
  });

  it("keeps the delays when Docker cannot start the container", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(ClusterService.startStopped).mockRejectedValue(new Error("no space left on device"));

    await checkAfter(5 * SECOND);
    await checkAfter(5 * SECOND);
    expect(ClusterService.startStopped).toHaveBeenCalledOnce();

    await checkAfter(25 * SECOND);
    expect(ClusterService.startStopped).toHaveBeenCalledTimes(2);
  });

  it("starts counting again once the cluster ran for 10 minutes", async () => {
    await checkAfter(5 * SECOND);
    vi.setSystemTime(Date.now() + 10 * MINUTE);
    run = { ...run, finishedAt: new Date() };

    await checkAfter(5 * SECOND);

    expect(ClusterService.startStopped).toHaveBeenCalledTimes(2);
  });

  it("tries again after someone started the cluster by hand", async () => {
    for (let restarts = 0; restarts < 6; restarts++) {
      await checkAfter(5 * MINUTE);
      run = { ...run, finishedAt: new Date() };
    }
    expect(AlertService.restartsExhausted).toHaveBeenCalledOnce();

    vi.setSystemTime(Date.now() + MINUTE);
    exit(10 * SECOND);
    await checkAfter(5 * SECOND);

    expect(ClusterService.startStopped).toHaveBeenCalledTimes(6);
  });

  it("does not record a cluster someone stopped in the meantime", async () => {
    vi.mocked(ClusterService.startStopped).mockResolvedValue(false);

    await checkAfter(5 * SECOND);

    expect(ActivityService.recordBySystem).not.toHaveBeenCalled();
  });

  it.each([
    [
      "is turned off",
      () =>
        vi
          .mocked(ContainerImageRepository.findFirstAutoRestart)
          .mockResolvedValue({ autoRestart: false }),
    ],
    [
      "was stopped on purpose",
      () =>
        vi
          .mocked(ClusterRepository.findManyWithContainerId)
          .mockResolvedValue([{ ...cluster, desiredStatus: "STOPPED" }]),
    ],
    ["is busy", () => vi.mocked(ClusterOperationService.isBusy).mockReturnValue(true)],
    [
      "is running",
      () =>
        vi
          .mocked(DockerService.containerStates)
          .mockResolvedValue(new Map([["container-0", "running"]])),
    ],
    [
      "has no container anymore",
      () => vi.mocked(DockerService.containerStates).mockResolvedValue(new Map()),
    ],
  ])("leaves the cluster alone when it %s", async (_, arrange) => {
    arrange();

    await checkAfter(MINUTE);

    expect(ClusterService.startStopped).not.toHaveBeenCalled();
  });
});

describe("RestartService settings", () => {
  it("reads the setting", async () => {
    expect(await RestartService.getSettings()).toEqual({ autoRestart: true });
  });

  it("answers 404 without a container image", async () => {
    vi.mocked(ContainerImageRepository.findFirstAutoRestart).mockResolvedValue(null);
    vi.mocked(ContainerImageRepository.updateAutoRestart).mockResolvedValue(null);

    await expect(RestartService.getSettings()).rejects.toThrow("Container image not found");
    await expect(RestartService.updateSettings({ autoRestart: false })).rejects.toThrow(
      "Container image not found",
    );
  });
});
