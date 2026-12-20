import { beforeEach, describe, expect, it, vi } from "vitest";

import { FailedDependancyException } from "#exceptions/http-exceptions";
import ClusterSampleRepository from "#repositories/cluster-sample.repository";
import ClusterRepository from "#repositories/cluster.repository";
import ContainerImageRepository from "#repositories/container-image.repository";
import ClusterOperationService from "#services/cluster-operation.service";
import DockerService from "#services/docker.service";
import ResourcesService, { type ClusterPeak } from "#services/resources.service";

vi.mock("#repositories/cluster.repository", () => ({
  default: {
    findManyIdAndContainerId: vi.fn(),
  },
}));

vi.mock("#repositories/cluster-sample.repository", () => ({
  default: {
    findManyPeaks: vi.fn(),
  },
}));

vi.mock("#repositories/container-image.repository", () => ({
  default: {
    findFirstResources: vi.fn(),
    updateResources: vi.fn(),
  },
}));

vi.mock("#services/docker.service", () => ({
  default: {
    containerResources: vi.fn(),
    containerStates: vi.fn(),
    containerStats: vi.fn(),
    hostResources: vi.fn(),
    updateContainerResources: vi.fn(),
  },
}));

const MB = 1024 * 1024;
const DAY = 86_400_000;
const host = { memory: 8_192 * MB, cpus: 8 };
const now = new Date("2026-12-20T12:00:00Z");

function usage(memoryMb: number) {
  return {
    cpuPercentage: 0,
    memory: { usage: memoryMb * MB, percentage: 0 },
    network: [],
  };
}

function peak(clusterId: number, days: number, memoryMb: number, cpuPercentage: number) {
  return {
    clusterId,
    since: new Date(now.getTime() - days * DAY),
    memoryUsage: memoryMb * MB,
    cpuPercentage,
  } satisfies ClusterPeak;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(DockerService.hostResources).mockResolvedValue(host);
  vi.mocked(ClusterSampleRepository.findManyPeaks).mockResolvedValue([]);
  vi.mocked(DockerService.containerResources).mockResolvedValue(new Map());
  vi.mocked(DockerService.updateContainerResources).mockResolvedValue(undefined);
  vi.mocked(DockerService.containerStates).mockResolvedValue(
    new Map([
      ["container-0", "running"],
      ["container-1", "running"],
    ]),
  );
  vi.mocked(DockerService.containerStats).mockResolvedValue(usage(100));
  vi.mocked(ContainerImageRepository.findFirstResources).mockResolvedValue({
    botId: "bot",
    memoryLimitMb: 512,
    cpuLimit: 1.5,
  });
  vi.mocked(ContainerImageRepository.updateResources).mockImplementation((data) =>
    Promise.resolve(data),
  );
  vi.mocked(ClusterRepository.findManyIdAndContainerId).mockResolvedValue([
    { id: 0, containerId: "container-0" },
    { id: 1, containerId: "container-1" },
  ]);
});

describe("container limits", () => {
  it("maps the limits to the host config, with swap equal to memory", () => {
    expect(ResourcesService.hostConfig({ memoryLimitMb: 512, cpuLimit: 1.5 })).toEqual({
      Memory: 512 * MB,
      MemorySwap: 512 * MB,
      NanoCpus: 1_500_000_000,
    });
  });

  it("leaves out the limits that are not set", () => {
    expect(ResourcesService.hostConfig({ memoryLimitMb: null, cpuLimit: null })).toEqual({});
    expect(ResourcesService.hostConfig({ memoryLimitMb: null, cpuLimit: 0.25 })).toEqual({
      NanoCpus: 250_000_000,
    });
  });

  it("lifts a removed limit to the whole host, since Docker ignores 0 on an update", () => {
    expect(ResourcesService.liveUpdate({ memoryLimitMb: null, cpuLimit: null }, host)).toEqual({
      Memory: host.memory,
      MemorySwap: host.memory,
      NanoCpus: 8_000_000_000,
    });
  });

  it.each([
    [{ memoryLimitMb: 512, cpuLimit: 1.5 }, { Memory: 512 * MB, NanoCpus: 1.5e9 }, true],
    [{ memoryLimitMb: 512, cpuLimit: 1.5 }, { Memory: 256 * MB, NanoCpus: 1.5e9 }, false],
    [{ memoryLimitMb: 512, cpuLimit: 1.5 }, { Memory: 512 * MB, NanoCpus: 0 }, false],
    [{ memoryLimitMb: null, cpuLimit: null }, { Memory: 0, NanoCpus: 0 }, true],
    [{ memoryLimitMb: null, cpuLimit: null }, { Memory: host.memory, NanoCpus: 8e9 }, true],
    [{ memoryLimitMb: null, cpuLimit: null }, { Memory: 512 * MB, NanoCpus: 0 }, false],
  ])("tells whether %o is applied to a container with %o", (limits, container, applied) => {
    expect(ResourcesService.isApplied(limits, host, container)).toBe(applied);
  });
});

describe("limit suggestions", () => {
  it("suggests the busiest cluster's peak plus a margin", () => {
    expect(ResourcesService.suggest([peak(0, 7, 300, 30), peak(1, 7, 410, 60)], host, now)).toEqual(
      {
        memoryMb: { clusterId: 1, days: 7, peak: 410, suggested: 600 },
        cpu: { clusterId: 1, days: 7, peak: 0.6, suggested: 1 },
      },
    );
  });

  it("rounds the suggestions up to 50 MB and a quarter of a core", () => {
    expect(ResourcesService.suggest([peak(0, 3, 100, 70)], host, now)).toEqual({
      memoryMb: { clusterId: 0, days: 3, peak: 100, suggested: 150 },
      cpu: { clusterId: 0, days: 3, peak: 0.7, suggested: 1.25 },
    });
  });

  it("counts the days from the oldest sample, up to 7", () => {
    const { memoryMb } = ResourcesService.suggest(
      [peak(0, 2.5, 200, 10), peak(1, 12, 100, 10)],
      host,
      now,
    );

    expect(memoryMb?.days).toBe(7);
  });

  it("suggests at least the smallest limits", () => {
    expect(ResourcesService.suggest([peak(0, 2, 10, 1)], host, now)).toMatchObject({
      memoryMb: { suggested: 64 },
      cpu: { suggested: 0.25 },
    });
  });

  it.each([
    ["without samples", []],
    ["with less than a day of history", [peak(0, 0.5, 400, 50)]],
  ])("suggests nothing %s", (_case, peaks) => {
    expect(ResourcesService.suggest(peaks, host, now)).toEqual({ memoryMb: null, cpu: null });
  });

  it("suggests nothing that would not limit anything on this host", () => {
    expect(ResourcesService.suggest([peak(0, 7, 7_000, 700)], host, now)).toEqual({
      memoryMb: null,
      cpu: null,
    });
  });
});

describe("saved limits", () => {
  it("lists the clusters whose container misses the saved limits", async () => {
    vi.mocked(DockerService.containerResources).mockResolvedValue(
      new Map([
        ["container-0", { Memory: 512 * MB, NanoCpus: 1.5e9 }],
        ["container-1", { Memory: 0, NanoCpus: 0 }],
      ]),
    );

    await expect(ResourcesService.get(now)).resolves.toMatchObject({
      memoryLimitMb: 512,
      cpuLimit: 1.5,
      unsynced: [1],
    });
    expect(ClusterSampleRepository.findManyPeaks).toHaveBeenCalledWith(
      "bot",
      new Date(now.getTime() - 7 * DAY),
    );
  });

  it("reports a 404 without a container image", async () => {
    vi.mocked(ContainerImageRepository.findFirstResources).mockResolvedValue(null);

    await expect(ResourcesService.get()).rejects.toMatchObject({ status: 404 });
  });
});

describe("limits update", () => {
  it("saves the limits and applies them to every container right away", async () => {
    await expect(
      ResourcesService.update({ memoryLimitMb: 512, cpuLimit: 1.5 }),
    ).resolves.toMatchObject({ failed: [] });

    expect(ContainerImageRepository.updateResources).toHaveBeenCalledWith({
      memoryLimitMb: 512,
      cpuLimit: 1.5,
    });
    for (const containerId of ["container-0", "container-1"]) {
      expect(DockerService.updateContainerResources).toHaveBeenCalledWith(containerId, {
        Memory: 512 * MB,
        MemorySwap: 512 * MB,
        NanoCpus: 1_500_000_000,
      });
    }
  });

  it("updates one container at a time", async () => {
    let updating = 0;
    let concurrent = 0;
    vi.mocked(DockerService.updateContainerResources).mockImplementation(async () => {
      updating += 1;
      concurrent = Math.max(concurrent, updating);
      await new Promise((resolve) => setTimeout(resolve, 5));
      updating -= 1;
    });

    await ResourcesService.update({ memoryLimitMb: 512, cpuLimit: null });

    expect(DockerService.updateContainerResources).toHaveBeenCalledTimes(2);
    expect(concurrent).toBe(1);
  });

  it("refuses a memory limit under what a running cluster uses now", async () => {
    vi.mocked(DockerService.containerStats)
      .mockResolvedValueOnce(usage(200))
      .mockResolvedValueOnce(usage(410.2));

    await expect(
      ResourcesService.update({ memoryLimitMb: 400, cpuLimit: null }),
    ).rejects.toMatchObject({
      status: 400,
      message: "Cluster 1 uses 411 MB right now, use at least that",
    });
    expect(ContainerImageRepository.updateResources).not.toHaveBeenCalled();
    expect(DockerService.updateContainerResources).not.toHaveBeenCalled();
  });

  it("ignores the usage of the stopped clusters", async () => {
    vi.mocked(DockerService.containerStates).mockResolvedValue(
      new Map([
        ["container-0", "exited"],
        ["container-1", "running"],
      ]),
    );

    await ResourcesService.update({ memoryLimitMb: 128, cpuLimit: null });

    expect(DockerService.containerStats).toHaveBeenCalledExactlyOnceWith("container-1");
    expect(DockerService.updateContainerResources).toHaveBeenCalledTimes(2);
  });

  it("checks no usage when only the CPU is limited", async () => {
    await ResourcesService.update({ memoryLimitMb: null, cpuLimit: 1 });

    expect(DockerService.containerStats).not.toHaveBeenCalled();
  });

  it("removes the limits from the running containers", async () => {
    await ResourcesService.update({ memoryLimitMb: null, cpuLimit: null });

    expect(DockerService.updateContainerResources).toHaveBeenCalledWith("container-0", {
      Memory: host.memory,
      MemorySwap: host.memory,
      NanoCpus: 8_000_000_000,
    });
  });

  it("reports the clusters Docker refused, and keeps the saved limits", async () => {
    vi.mocked(DockerService.updateContainerResources)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(
        new FailedDependancyException({
          message: "Docker Engine API returned a 500 Cannot update container",
        }),
      );

    await expect(
      ResourcesService.update({ memoryLimitMb: 512, cpuLimit: null }),
    ).resolves.toMatchObject({
      failed: [{ id: 1, reason: "Docker Engine API returned a 500 Cannot update container" }],
    });
    expect(ContainerImageRepository.updateResources).toHaveBeenCalled();
  });

  it.each([
    [{ memoryLimitMb: 16_384, cpuLimit: null }, "The host has 8192 MB of memory, use at most that"],
    [{ memoryLimitMb: null, cpuLimit: 12 }, "The host has 8 CPUs, use at most 8 cores"],
  ])("refuses %o, more than the host has", async (limits, message) => {
    await expect(ResourcesService.update(limits)).rejects.toMatchObject({ status: 400, message });
    expect(ContainerImageRepository.updateResources).not.toHaveBeenCalled();
  });

  it("refuses an update while the clusters are being deployed", async () => {
    let finish = () => {};
    const deployment = ClusterOperationService.runOnLayout(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );

    await expect(
      ResourcesService.update({ memoryLimitMb: 512, cpuLimit: null }),
    ).rejects.toMatchObject({ status: 409 });
    expect(ContainerImageRepository.updateResources).not.toHaveBeenCalled();
    finish();
    await deployment;
  });

  it("reports a 404 without a container image", async () => {
    vi.mocked(ContainerImageRepository.updateResources).mockResolvedValue(null);

    await expect(
      ResourcesService.update({ memoryLimitMb: 512, cpuLimit: null }),
    ).rejects.toMatchObject({ status: 404 });
    expect(DockerService.updateContainerResources).not.toHaveBeenCalled();
  });
});
