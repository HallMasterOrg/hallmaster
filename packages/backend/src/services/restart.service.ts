import { NotFoundException } from "#exceptions/http-exceptions";
import type { Cluster as ClusterRow } from "#prisma/client";
import ClusterRepository from "#repositories/cluster.repository";
import ContainerImageRepository from "#repositories/container-image.repository";
import type { RestartSettings } from "#schemas/restart.schema";

import ActivityService from "./activity.service";
import AlertService from "./alert.service";
import ClusterOperationService from "./cluster-operation.service";
import ClusterService from "./cluster.service";
import DockerService from "./docker.service";

type StoppedCluster = Pick<ClusterRow, "id" | "containerId">;
type Streak = {
  containerId: string;
  startedAt: number;
  triedAt: number;
  restarts: number;
  gaveUp: boolean;
};

const CHECK_INTERVAL = 5_000;
const STABLE_AFTER = 10 * 60_000;
const DELAYS = [5_000, 30_000, 60_000, 2 * 60_000, 5 * 60_000];

export default class RestartService {
  private static readonly streaks = new Map<ClusterRow["id"], Streak>();

  private static report(error: unknown) {
    console.error("Could not restart a stopped cluster", error);
  }

  public static async getSettings(): Promise<RestartSettings> {
    const settings = await ContainerImageRepository.findFirstAutoRestart();
    if (settings === null) throw new NotFoundException({ message: "Container image not found" });

    return settings;
  }

  public static async updateSettings({ autoRestart }: RestartSettings): Promise<RestartSettings> {
    const settings = await ContainerImageRepository.updateAutoRestart(autoRestart);
    if (settings === null) throw new NotFoundException({ message: "Container image not found" });

    this.streaks.clear();

    return settings;
  }

  private static async findStopped(): Promise<StoppedCluster[]> {
    const clusters = (await ClusterRepository.findManyWithContainerId()).filter(
      ({ id, desiredStatus }) => desiredStatus === "RUNNING" && !ClusterOperationService.isBusy(id),
    );
    if (clusters.length === 0) return [];

    const states = await DockerService.containerStates(
      clusters.map(({ containerId }) => containerId),
    );

    return clusters.filter(({ containerId }) => states.get(containerId) === "exited");
  }

  private static streak({ id, containerId }: StoppedCluster, startedAt: number, stoppedAt: number) {
    const current = this.streaks.get(id);
    const continues =
      current !== undefined &&
      current.containerId === containerId &&
      current.startedAt === startedAt &&
      stoppedAt - startedAt < STABLE_AFTER;
    if (continues) return current;

    const streak = { containerId, startedAt, triedAt: 0, restarts: 0, gaveUp: false };
    this.streaks.set(id, streak);

    return streak;
  }

  private static async restart(cluster: StoppedCluster) {
    const run = await DockerService.containerRun(cluster.containerId);
    if (run === undefined) return;

    const streak = this.streak(cluster, run.startedAt.getTime(), run.finishedAt.getTime());
    if (streak.gaveUp) return;

    if (streak.restarts >= DELAYS.length) {
      streak.gaveUp = true;
      await AlertService.restartsExhausted(cluster.id, streak.restarts);
      return;
    }

    const now = Date.now();
    const since = Math.max(run.finishedAt.getTime(), streak.triedAt);
    if (now < since + DELAYS[streak.restarts]) return;

    streak.restarts++;
    streak.triedAt = now;
    if (!(await ClusterService.startStopped(cluster.id))) return;

    const restarted = await DockerService.containerRun(cluster.containerId);
    streak.startedAt = restarted?.startedAt.getTime() ?? streak.startedAt;

    await ActivityService.recordBySystem({
      action: "cluster.auto-restart",
      target: { id: cluster.id },
    });
    await ClusterService.waitUntilReady(cluster.containerId).catch(() => undefined);
  }

  public static async check() {
    const settings = await ContainerImageRepository.findFirstAutoRestart();
    if (!settings?.autoRestart) return;

    for (const cluster of await this.findStopped()) {
      await this.restart(cluster).catch((error: unknown) => this.report(error));
    }
  }

  public static start() {
    let stopped = false;
    let timer: NodeJS.Timeout | undefined;

    const tick = async () => {
      await this.check().catch((error: unknown) => this.report(error));
      if (!stopped) timer = setTimeout(() => void tick(), CHECK_INTERVAL);
    };

    timer = setTimeout(() => void tick(), CHECK_INTERVAL);

    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }
}
