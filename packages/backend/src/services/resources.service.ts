import { BadRequestException, NotFoundException } from "#exceptions/http-exceptions";
import ClusterSampleRepository from "#repositories/cluster-sample.repository";
import ClusterRepository from "#repositories/cluster.repository";
import ContainerImageRepository from "#repositories/container-image.repository";
import type { ClusterId } from "#schemas/cluster.schema";
import {
  MEMORY_LIMIT_MIN_MB,
  type ResourceLimits,
  type Resources,
  type ResourcesUpdate,
  type ResourceSuggestion,
} from "#schemas/resources.schema";

import ClusterOperationService from "./cluster-operation.service";
import DockerService, { type ContainerResources } from "./docker.service";

type HostResources = { memory: number; cpus: number };

type AppliedResources = Pick<ContainerResources, "Memory" | "NanoCpus">;

type ClusterContainer = { id: ClusterId; containerId: string };

export type ClusterPeak = {
  clusterId: ClusterId;
  since: Date;
  memoryUsage: number;
  cpuPercentage: number;
};

const MB = 1024 * 1024;
const NANO_CPUS = 1e9;
const DAY_MILLISECONDS = 86_400_000;
const SUGGESTION_DAYS = 7;
const MEMORY_MARGIN = 1.4;
const MEMORY_STEP_MB = 50;
const CPU_MARGIN = 1.5;
const CPU_STEP = 0.25;

export default class ResourcesService {
  public static hostConfig({ memoryLimitMb, cpuLimit }: ResourceLimits) {
    return {
      ...(memoryLimitMb !== null && {
        Memory: memoryLimitMb * MB,
        MemorySwap: memoryLimitMb * MB,
      }),
      ...(cpuLimit !== null && { NanoCpus: Math.round(cpuLimit * NANO_CPUS) }),
    } satisfies Partial<ContainerResources>;
  }

  public static liveUpdate(
    { memoryLimitMb, cpuLimit }: ResourceLimits,
    host: HostResources,
  ): ContainerResources {
    const memory = memoryLimitMb === null ? host.memory : memoryLimitMb * MB;

    return {
      Memory: memory,
      MemorySwap: memory,
      NanoCpus: Math.round((cpuLimit ?? host.cpus) * NANO_CPUS),
    };
  }

  public static isApplied(
    limits: ResourceLimits,
    host: HostResources,
    { Memory, NanoCpus }: AppliedResources,
  ) {
    const expected = this.liveUpdate(limits, host);
    const memory =
      limits.memoryLimitMb === null
        ? Memory === 0 || Memory >= expected.Memory
        : Memory === expected.Memory;
    const cpu =
      limits.cpuLimit === null
        ? NanoCpus === 0 || NanoCpus >= expected.NanoCpus
        : NanoCpus === expected.NanoCpus;

    return memory && cpu;
  }

  private static days(peaks: ClusterPeak[], now: Date) {
    const since = Math.min(...peaks.map(({ since }) => since.getTime()));

    return Math.min(SUGGESTION_DAYS, Math.floor((now.getTime() - since) / DAY_MILLISECONDS));
  }

  private static busiest(peaks: ClusterPeak[], measure: (peak: ClusterPeak) => number) {
    return peaks.reduce((busiest, peak) => (measure(peak) > measure(busiest) ? peak : busiest));
  }

  private static roundUp(value: number, step: number) {
    return Math.ceil(value / step) * step;
  }

  public static suggest(peaks: ClusterPeak[], host: HostResources, now = new Date()) {
    const none = { memoryMb: null, cpu: null };
    if (peaks.length === 0) return none;

    const days = this.days(peaks, now);
    if (days < 1) return none;

    const memory = this.busiest(peaks, ({ memoryUsage }) => memoryUsage);
    const peakMb = memory.memoryUsage / MB;
    const suggestedMb = Math.max(
      MEMORY_LIMIT_MIN_MB,
      this.roundUp(peakMb * MEMORY_MARGIN, MEMORY_STEP_MB),
    );

    const cpu = this.busiest(peaks, ({ cpuPercentage }) => cpuPercentage);
    const peakCores = cpu.cpuPercentage / 100;
    const suggestedCores = Math.max(CPU_STEP, this.roundUp(peakCores * CPU_MARGIN, CPU_STEP));

    return {
      memoryMb:
        peakMb > 0 && suggestedMb * MB < host.memory
          ? { clusterId: memory.clusterId, days, peak: Math.round(peakMb), suggested: suggestedMb }
          : null,
      cpu:
        peakCores > 0 && suggestedCores < host.cpus
          ? {
              clusterId: cpu.clusterId,
              days,
              peak: Math.round(peakCores * 100) / 100,
              suggested: suggestedCores,
            }
          : null,
    } satisfies Record<string, ResourceSuggestion | null>;
  }

  private static async unsynced(limits: ResourceLimits, host: HostResources) {
    const clusters = await ClusterRepository.findManyIdAndContainerId();
    const applied = await DockerService.containerResources(
      clusters.map(({ containerId }) => containerId),
    );

    return clusters
      .filter(({ containerId }) => {
        const resources = applied.get(containerId);

        return resources !== undefined && !this.isApplied(limits, host, resources);
      })
      .map(({ id }) => id)
      .sort((a, b) => a - b);
  }

  public static async get(now = new Date()): Promise<Resources> {
    const saved = await ContainerImageRepository.findFirstResources();
    if (saved === null) throw new NotFoundException({ message: "Container image not found" });

    const limits = { memoryLimitMb: saved.memoryLimitMb, cpuLimit: saved.cpuLimit };
    const since = new Date(now.getTime() - SUGGESTION_DAYS * DAY_MILLISECONDS);
    const [host, peaks] = await Promise.all([
      DockerService.hostResources(),
      ClusterSampleRepository.findManyPeaks(saved.botId, since),
    ]);

    return {
      ...limits,
      unsynced: await this.unsynced(limits, host),
      suggestions: this.suggest(peaks, host, now),
    };
  }

  private static validate({ memoryLimitMb, cpuLimit }: ResourceLimits, host: HostResources) {
    if (memoryLimitMb !== null && memoryLimitMb * MB > host.memory) {
      throw new BadRequestException({
        message: `The host has ${Math.floor(host.memory / MB)} MB of memory, use at most that`,
      });
    }

    if (cpuLimit !== null && cpuLimit > host.cpus) {
      throw new BadRequestException({
        message: `The host has ${host.cpus} CPUs, use at most ${host.cpus} cores`,
      });
    }
  }

  private static async ensureFits(clusters: ClusterContainer[], memoryLimitMb: number | null) {
    if (memoryLimitMb === null) return;

    const states = await DockerService.containerStates(
      clusters.map(({ containerId }) => containerId),
    );
    const usages = await Promise.all(
      clusters
        .filter(({ containerId }) => states.get(containerId) === "running")
        .map(async ({ id, containerId }) => ({
          id,
          usage: (await DockerService.containerStats(containerId)).memory.usage,
        })),
    );

    const busiest = usages.reduce<(typeof usages)[number] | null>(
      (busiest, cluster) => (cluster.usage > (busiest?.usage ?? 0) ? cluster : busiest),
      null,
    );
    if (busiest !== null && busiest.usage > memoryLimitMb * MB) {
      throw new BadRequestException({
        message: `Cluster ${busiest.id} uses ${Math.ceil(busiest.usage / MB)} MB right now, use at least that`,
      });
    }
  }

  private static async apply(clusters: ClusterContainer[], resources: ContainerResources) {
    const failed: ResourcesUpdate["failed"] = [];

    for (const { id, containerId } of clusters) {
      try {
        await DockerService.updateContainerResources(containerId, resources);
      } catch (error) {
        failed.push({ id, reason: error instanceof Error ? error.message : String(error) });
      }
    }

    return failed;
  }

  public static async update(limits: ResourceLimits): Promise<ResourcesUpdate> {
    const host = await DockerService.hostResources();
    this.validate(limits, host);

    const failed = await ClusterOperationService.runOnLayout(async () => {
      const clusters = await ClusterRepository.findManyIdAndContainerId();
      await this.ensureFits(clusters, limits.memoryLimitMb);

      const saved = await ContainerImageRepository.updateResources(limits);
      if (saved === null) throw new NotFoundException({ message: "Container image not found" });

      return this.apply(clusters, this.liveUpdate(limits, host));
    });

    return { ...(await this.get()), failed };
  }
}
