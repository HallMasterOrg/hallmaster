import { createHash } from "node:crypto";
import { addAbortSignal, type Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";

import { BadRequestException, NotFoundException } from "#exceptions/http-exceptions";
import type { Bot, Cluster as ClusterRow, ContainerImage } from "#prisma/client";
import BotRepository from "#repositories/bot.repository";
import ClusterRepository from "#repositories/cluster.repository";
import ContainerImageRepository from "#repositories/container-image.repository";
import EnvironmentVariableRepository from "#repositories/environment-variable.repository";
import type {
  Cluster,
  ClusterAction,
  ClusterId,
  ClusterLog,
  ClusterLogsQuery,
  ClustersBulkActionResult,
  ClusterStatus,
  UpdateClusters,
} from "#schemas/cluster.schema";
import type { EnvironmentVariables } from "#schemas/environment.schema";

import ActivityService from "./activity.service";
import AlertService from "./alert.service";
import ClusterOperationService from "./cluster-operation.service";
import DockerService from "./docker.service";
import HealthcheckService from "./healthcheck.service";
import NetworkService from "./network.service";
import ProxyService, { PROXIED_LABEL, PROXY_VARIABLE, type ProxyRouting } from "./proxy.service";
import ResourcesService from "./resources.service";
import ShardRecommendationService from "./shard-recommendation.service";

type PendingStatus = Extract<ClusterStatus, "STARTING" | "UPDATING" | "WAITING">;
type ContainerImageReference = Pick<ContainerImage, "serverName" | "image" | "tag">;
type ContainerRuntime = ContainerImageReference &
  Pick<
    ContainerImage,
    | "memoryLimitMb"
    | "cpuLimit"
    | "healthcheckCommand"
    | "healthcheckStartPeriodSeconds"
    | "networks"
  >;
type DeployedCluster = Pick<ClusterRow, "id" | "shardIds" | "desiredStatus" | "containerId">;
type Deployment = {
  bot: Pick<Bot, "id" | "token" | "totalShards">;
  containerImage: ContainerRuntime;
  environment: EnvironmentVariables;
  proxy: ProxyRouting | null;
};

export type RolloutOutcome = { failure: null } | { failure: string; restored: boolean };

const DEPLOYMENT_LABEL = "dev.hallmaster.deployment";
const PREVIOUS_SUFFIX = "-previous";
const RESTRICTIONS = {
  CapDrop: ["NET_RAW", "MKNOD", "AUDIT_WRITE", "SETFCAP", "SYS_CHROOT"],
  SecurityOpt: ["no-new-privileges"],
};

const LOGS_RETRY_MILLISECONDS = 1_000;

export default class ClusterService {
  private static readonly pendingStatuses = new Map<ClusterId, PendingStatus>();

  private static setPending(ids: ClusterId[], status: PendingStatus) {
    for (const id of ids) {
      this.pendingStatuses.set(id, status);
    }
  }

  private static clearPending(ids: ClusterId[]) {
    for (const id of ids) {
      this.pendingStatuses.delete(id);
    }
  }

  private static async track<T>(
    ids: ClusterId[],
    status: PendingStatus,
    operation: () => Promise<T>,
  ) {
    return ClusterOperationService.run(ids, async () => {
      this.setPending(ids, status);

      try {
        return await operation();
      } finally {
        this.clearPending(ids);
      }
    });
  }

  private static async readiness() {
    return HealthcheckService.readiness(await ContainerImageRepository.findFirstReadiness());
  }

  private static reason(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }

  private static async alert(task: Promise<unknown>) {
    await task.catch((error: unknown) => console.error("Could not update the alerts", error));
  }

  private static status(
    desiredStatus: ClusterRow["desiredStatus"],
    containerState: string | undefined,
    pendingStatus: PendingStatus | undefined,
  ): ClusterStatus {
    if (pendingStatus !== undefined) {
      return pendingStatus;
    }

    switch (containerState) {
      case undefined:
        return "ERROR";
      case "running":
        return "RUNNING";
      case "restarting":
        return "STARTING";
      default:
        return desiredStatus === "RUNNING" ? "ERROR" : "STOPPED";
    }
  }

  private static async findManyObserved() {
    const clusters = await ClusterRepository.findManyWithContainerId();
    const containerStates = await DockerService.containerStates(
      clusters.map(({ containerId }) => containerId),
    );

    return clusters.map(({ id, shardIds, desiredStatus, containerId }) => ({
      id,
      shardIds,
      containerId,
      running: containerStates.get(containerId) === "running",
      status: this.status(
        desiredStatus,
        containerStates.get(containerId),
        this.pendingStatuses.get(id),
      ),
    }));
  }

  private static async findObserved(id: ClusterId) {
    const cluster = (await this.findManyObserved()).find((cluster) => cluster.id === id);
    if (cluster === undefined) {
      throw new NotFoundException({ message: `Cluster ${id} not found` });
    }

    return cluster;
  }

  private static imageReference({ serverName, image, tag }: ContainerImageReference) {
    return `${serverName}/${image}:${tag}`;
  }

  private static containerName(botId: Bot["id"], id: ClusterId) {
    return `${botId}-${id}`;
  }

  private static deployment(
    token: Bot["token"],
    containerImage: ContainerRuntime,
    environment: EnvironmentVariables,
    proxy: ProxyRouting | null,
  ) {
    const healthcheck = HealthcheckService.containerHealthcheck(containerImage);

    return createHash("sha256")
      .update(
        JSON.stringify([
          token,
          this.imageReference(containerImage),
          environment,
          ...(healthcheck === undefined ? [] : [healthcheck]),
          ...(proxy === null ? [] : [proxy.url]),
          ...(containerImage.networks.length === 0 ? [] : [containerImage.networks]),
        ]),
      )
      .digest("hex");
  }

  private static async loadDeployment(tag?: ContainerImage["tag"]): Promise<Deployment> {
    const [bot, containerImage, environment, proxy] = await Promise.all([
      BotRepository.findFirstIdTokenAndTotalShards(),
      ContainerImageRepository.findFirst(),
      EnvironmentVariableRepository.findMany(),
      ProxyService.routing(),
    ]);
    if (bot === null) throw new NotFoundException({ message: "Bot not found" });
    if (containerImage === null)
      throw new NotFoundException({ message: "Container image not found" });

    const deployed = { ...containerImage, tag: tag ?? containerImage.tag };
    await NetworkService.ensureAvailable(deployed.networks);
    await DockerService.ensureImage(deployed);

    return { bot, containerImage: deployed, environment, proxy };
  }

  private static async createContainer(
    cluster: Pick<ClusterRow, "id" | "shardIds">,
    bot: Pick<Bot, "id" | "token" | "totalShards">,
    containerImage: ContainerRuntime,
    environment: EnvironmentVariables,
    proxy: ProxyRouting | null,
  ) {
    const shards = cluster.shardIds.join(",");
    const imageLabels = await DockerService.imageLabelNames(containerImage);

    const container = await DockerService.create(
      {
        Image: this.imageReference(containerImage),
        Env: [
          ...environment.map(({ key, value }) => `${key}=${value}`),
          `DISCORD_BOT_TOKEN=${bot.token}`,
          `TOTAL_SHARDS=${bot.totalShards}`,
          `SHARD_ID_LIST=${shards}`,
          ...(proxy === null ? [] : [`${PROXY_VARIABLE}=${proxy.url}`]),
        ],
        Labels: {
          ...Object.fromEntries(imageLabels.map((name) => [name, ""])),
          "dev.hallmaster.cluster": cluster.id.toString(),
          "dev.hallmaster.shards": shards,
          [DEPLOYMENT_LABEL]: this.deployment(bot.token, containerImage, environment, proxy),
          ...(proxy === null ? {} : { [PROXIED_LABEL]: "true" }),
        },
        HostConfig: {
          ...RESTRICTIONS,
          ...ResourcesService.hostConfig(containerImage),
          ...(proxy === null ? {} : { NetworkMode: proxy.network }),
        },
        Healthcheck: HealthcheckService.containerHealthcheck(containerImage),
      },
      this.containerName(bot.id, cluster.id),
    );
    for (const network of containerImage.networks) {
      await DockerService.connectNetwork(network, container.Id);
    }

    return container.Id;
  }

  private static async create(
    cluster: Pick<ClusterRow, "id" | "shardIds" | "desiredStatus"> &
      Partial<Pick<ClusterRow, "createdAt" | "stoppedAt">>,
    bot: Pick<Bot, "id" | "token" | "totalShards">,
    containerImage: ContainerRuntime,
    environment: EnvironmentVariables,
    proxy: ProxyRouting | null,
  ) {
    const containerId = await this.createContainer(
      cluster,
      bot,
      containerImage,
      environment,
      proxy,
    );

    await ClusterRepository.create({
      id: cluster.id,
      botId: bot.id,
      containerId,
      shardIds: cluster.shardIds,
      desiredStatus: cluster.desiredStatus,
      createdAt: cluster.createdAt,
      stoppedAt: cluster.stoppedAt,
    });

    return containerId;
  }

  private static async findWithContainerId(id: ClusterId) {
    const cluster = await ClusterRepository.findFirstWithContainerIdById(id);
    if (cluster === null) throw new NotFoundException({ message: `Cluster ${id} not found` });

    return cluster;
  }

  private static async ensureContainer(
    cluster: Pick<ClusterRow, "id" | "shardIds" | "containerId">,
  ) {
    const states = await DockerService.containerStates([cluster.containerId]);
    if (states.has(cluster.containerId)) return cluster.containerId;

    const bot = await BotRepository.findFirstIdContainerImageTotalShardsAndToken();
    if (bot === null) throw new NotFoundException({ message: "Bot not found" });
    if (bot.containerImage === null)
      throw new NotFoundException({ message: "Container image not found" });

    await NetworkService.ensureAvailable(bot.containerImage.networks);
    await DockerService.ensureImage(bot.containerImage);
    const [environment, proxy] = await Promise.all([
      EnvironmentVariableRepository.findMany(),
      ProxyService.routing(),
    ]);
    const containerId = await this.createContainer(
      cluster,
      bot,
      bot.containerImage,
      environment,
      proxy,
    );
    await ClusterRepository.updateContainerIdById(containerId, cluster.id);

    return containerId;
  }

  private static async findRunningContainerId(id: ClusterId) {
    const cluster = await this.findObserved(id);
    if (cluster.status !== "RUNNING") {
      throw new BadRequestException({ message: `Cluster ${id} is not running` });
    }

    return cluster.containerId;
  }

  public static async get(id: ClusterId): Promise<Cluster> {
    const { shardIds, status } = await this.findObserved(id);

    return { id, shardIds, status };
  }

  public static async logs(id: ClusterId, options: ClusterLogsQuery) {
    const cluster = await ClusterRepository.findFirstContainerIdById(id);
    if (cluster === null) throw new NotFoundException({ message: `Cluster ${id} not found` });

    return DockerService.containerLogs(cluster.containerId, {
      tail: options.tail,
      since: options.since && Math.floor(options.since.getTime() / 1000),
      until: options.until && Math.ceil(options.until.getTime() / 1000),
      stdout: true,
      stderr: true,
      timestamps: true,
      follow: false,
    });
  }

  private static async nextRunningContainerId(id: ClusterId, signal: AbortSignal) {
    while (!signal.aborted) {
      await sleep(LOGS_RETRY_MILLISECONDS, undefined, { signal });

      const cluster = await ClusterRepository.findFirstContainerIdById(id);
      if (cluster === null) return undefined;

      const states = await DockerService.containerStates([cluster.containerId]);
      if (states.get(cluster.containerId) === "running") return cluster.containerId;
    }

    return undefined;
  }

  private static async *followLogs(
    id: ClusterId,
    firstRun: Readable,
    signal: AbortSignal,
  ): AsyncGenerator<ClusterLog> {
    let run = firstRun;
    let lastLogAt = Date.now();

    while (!signal.aborted) {
      const previousRunEndedAt = lastLogAt;

      for await (const log of addAbortSignal(signal, run) as AsyncIterable<ClusterLog>) {
        const at = log.timestamp === undefined ? Date.now() : Date.parse(log.timestamp);
        if (run !== firstRun && at <= previousRunEndedAt) continue;

        lastLogAt = at;
        yield log;
      }

      const containerId = await this.nextRunningContainerId(id, signal);
      if (containerId === undefined) return;

      run = await DockerService.streamContainerLogs(containerId, {
        since: Math.floor(lastLogAt / 1000),
        stdout: true,
        stderr: true,
        timestamps: true,
      });
    }
  }

  public static async streamLogs(id: ClusterId, signal: AbortSignal) {
    const cluster = await ClusterRepository.findFirstContainerIdById(id);
    if (cluster === null) throw new NotFoundException({ message: `Cluster ${id} not found` });

    const logs = await DockerService.streamContainerLogs(cluster.containerId, {
      tail: 0,
      stdout: true,
      stderr: true,
      timestamps: true,
    });

    return this.followLogs(id, logs, signal);
  }

  public static async stats(id: ClusterId) {
    const containerId = await this.findRunningContainerId(id);

    return DockerService.containerStats(containerId);
  }

  public static async getAllStats() {
    const clusters = (await this.findManyObserved()).filter(({ status }) => status === "RUNNING");
    const results = await Promise.allSettled(
      clusters.map(
        async ({ id, containerId }) =>
          [id, await DockerService.containerStats(containerId)] as const,
      ),
    );

    return Object.fromEntries(
      results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : [])),
    );
  }

  public static async streamStats(id: ClusterId) {
    const containerId = await this.findRunningContainerId(id);

    return DockerService.streamContainerStats(containerId);
  }

  public static async start(id: ClusterId) {
    const cluster = await this.findWithContainerId(id);

    await this.track([id], "STARTING", async () => {
      const containerId = await this.ensureContainer(cluster);
      await ClusterRepository.updateDesiredStatusById("RUNNING", id);
      await DockerService.startContainer(containerId);
    });

    return this.get(id);
  }

  public static async startStopped(id: ClusterId) {
    return this.track([id], "STARTING", async () => {
      const cluster = await this.findWithContainerId(id);
      if (cluster.desiredStatus !== "RUNNING") return false;

      const states = await DockerService.containerStates([cluster.containerId]);
      if (states.get(cluster.containerId) !== "exited") return false;

      await DockerService.startContainer(cluster.containerId);

      return true;
    });
  }

  public static async waitUntilReady(containerId: ClusterRow["containerId"]) {
    await DockerService.waitUntilReady(containerId, await this.readiness());
  }

  public static async stop(id: ClusterId) {
    const cluster = await ClusterRepository.findFirstContainerIdById(id);
    if (cluster === null) throw new NotFoundException({ message: `Cluster ${id} not found` });

    await ClusterOperationService.run([id], async () => {
      await ClusterRepository.updateDesiredStatusById("STOPPED", id);
      await DockerService.stopContainer(cluster.containerId);
    });

    return this.get(id);
  }

  public static async restart(id: ClusterId) {
    const cluster = await this.findWithContainerId(id);

    await this.track([id], "STARTING", async () => {
      const containerId = await this.ensureContainer(cluster);
      await ClusterRepository.updateDesiredStatusById("RUNNING", id);
      await DockerService.restartContainer(containerId);
    });

    return this.get(id);
  }

  public static async runAction(id: ClusterId, action: ClusterAction) {
    const actions = {
      start: () => this.start(id),
      stop: () => this.stop(id),
      restart: () => this.restart(id),
    } satisfies Record<ClusterAction, () => Promise<Cluster>>;

    return actions[action]();
  }

  public static async runActionOnAll(action: ClusterAction): Promise<ClustersBulkActionResult> {
    const clusters = await ClusterRepository.findManyId();
    const outcomes = await Promise.all(
      clusters.map(({ id }) =>
        this.runAction(id, action).then(
          () => ({ id, reason: null }),
          (error: unknown) => ({
            id,
            reason: error instanceof Error ? error.message : String(error),
          }),
        ),
      ),
    );

    return {
      succeeded: outcomes.filter(({ reason }) => reason === null).map(({ id }) => id),
      failed: outcomes.flatMap(({ id, reason }) => (reason === null ? [] : [{ id, reason }])),
    };
  }

  public static async remove(id: ClusterId): Promise<Cluster> {
    const { shardIds, status, containerId } = await this.findObserved(id);

    await ClusterOperationService.run([id], async () => {
      await DockerService.stopContainer(containerId);
      await DockerService.removeContainer(containerId);
      await ClusterRepository.deleteById(id);
    });

    return { id, shardIds, status };
  }

  public static async getAll(): Promise<Cluster[]> {
    const clusters = await this.findManyObserved();

    return clusters.map(({ id, shardIds, status }) => ({ id, shardIds, status }));
  }

  public static async getAllObserved(): Promise<(Cluster & { running: boolean })[]> {
    const clusters = await this.findManyObserved();

    return clusters.map(({ id, shardIds, status, running }) => ({ id, shardIds, status, running }));
  }

  public static async getOutdated(): Promise<ClusterId[]> {
    const [bot, containerImage, environment, clusters, proxy] = await Promise.all([
      BotRepository.findFirstIdAndToken(),
      ContainerImageRepository.findFirst(),
      EnvironmentVariableRepository.findMany(),
      ClusterRepository.findManyWithContainerId(),
      ProxyService.routing(),
    ]);
    if (bot === null || containerImage === null) return [];

    const deployment = this.deployment(bot.token, containerImage, environment, proxy);
    const labels = await DockerService.containerLabels(
      clusters.map(({ containerId }) => containerId),
    );

    return clusters
      .filter(({ containerId }) => labels.get(containerId)?.[DEPLOYMENT_LABEL] !== deployment)
      .map(({ id }) => id)
      .sort((a, b) => a - b);
  }

  public static async stopAll() {
    const clusters = await ClusterRepository.findManyIdAndContainerId();
    if (clusters.length === 0) {
      return;
    }

    const ids = clusters.map(({ id }) => id);

    return ClusterOperationService.runOnLayout(async () => {
      await Promise.all(
        clusters.map(({ containerId }) => DockerService.stopContainer(containerId)),
      );

      return ClusterRepository.updateManyDesiredStatusById("STOPPED", ids);
    });
  }

  public static async removeAll() {
    const clusters = await ClusterRepository.findManyIdAndContainerId();
    if (clusters.length === 0) return;

    const ids = clusters.map(({ id }) => id);

    return ClusterOperationService.runOnLayout(async () => {
      await Promise.all(
        clusters.map(({ containerId }) => DockerService.removeContainer(containerId)),
      );

      return ClusterRepository.deleteManyById(ids);
    });
  }

  private static async applyLayout(clusters: UpdateClusters) {
    const ids = new Set<UpdateClusters[number]["id"]>();
    const previous = await ClusterRepository.findMany();
    const previousIds = new Set(previous.map(({ id }) => id));

    for (const [index, cluster] of clusters.entries()) {
      if (cluster.shardIds.length === 0)
        throw new BadRequestException({ message: `Cluster at index ${index} is empty` });

      if (cluster.id === undefined) continue;

      if (ids.has(cluster.id))
        throw new BadRequestException({ message: `Duplicate cluster ${cluster.id}` });

      if (!previousIds.has(cluster.id))
        throw new BadRequestException({ message: `Cluster ${cluster.id} does not exist` });

      ids.add(cluster.id);
    }

    const shards = clusters.flatMap(({ shardIds }) => shardIds).sort((a, b) => a - b);
    for (let index = 0; index < shards.length; index++) {
      const shard = shards[index];

      if (shard !== index) {
        throw new BadRequestException({
          message: `Non-contiguous shard IDs, expected ${index} but got ${shard}`,
        });
      }
    }

    let nextId = 0;
    for (const cluster of clusters) {
      if (cluster.id !== undefined) continue;

      while (ids.has(nextId)) nextId++;
      cluster.id = nextId++;
    }

    const { bot, containerImage, environment, proxy } = await this.loadDeployment();
    const affectedIds = [...new Set([...previousIds, ...clusters.map(({ id }) => id!)])];
    this.setPending(affectedIds, "UPDATING");

    try {
      await this.stopAll();
      await this.removeAll();

      const updatedBot = await BotRepository.updateTotalShards({ totalShards: shards.length });
      if (updatedBot === null) {
        throw new NotFoundException({ message: "Bot not found" });
      }

      const kept = new Map(previous.map((cluster) => [cluster.id, cluster]));
      const created = await Promise.all(
        clusters.map(async (cluster) => {
          const { desiredStatus, createdAt, stoppedAt } = kept.get(cluster.id!) ?? {
            desiredStatus: "RUNNING",
          };
          const containerId = await this.create(
            { id: cluster.id!, shardIds: cluster.shardIds, desiredStatus, createdAt, stoppedAt },
            { ...bot, totalShards: updatedBot.totalShards },
            containerImage,
            environment,
            proxy,
          );

          return { id: cluster.id!, containerId, desiredStatus };
        }),
      );

      const started = created
        .filter(({ desiredStatus }) => desiredStatus === "RUNNING")
        .sort((a, b) => a.id - b.id);
      this.setPending(
        started.map(({ id }) => id),
        "WAITING",
      );

      return started;
    } finally {
      this.clearPending(affectedIds.filter((id) => this.pendingStatuses.get(id) === "UPDATING"));
    }
  }

  private static async startOneByOne(clusters: Pick<ClusterRow, "id" | "containerId">[]) {
    for (const { id, containerId } of clusters) {
      this.pendingStatuses.set(id, "STARTING");

      try {
        await DockerService.startContainer(containerId);
        await DockerService.waitUntilReady(containerId, await this.readiness());
        await this.alert(AlertService.deployed([id]));
      } catch (error) {
        const logs = await AlertService.lastLogs(containerId);
        await this.alert(
          AlertService.deploymentFailed(id, `Did not start: ${this.reason(error)}`, logs),
        );
      } finally {
        this.pendingStatuses.delete(id);
      }
    }
  }

  public static async updateAll(clusters: UpdateClusters) {
    await ClusterOperationService.startOnLayout(
      () => this.applyLayout(clusters),
      (started) => this.startOneByOne(started),
    );
    await this.alert(ShardRecommendationService.check());

    return this.getAll();
  }

  private static async replaceContainer(cluster: DeployedCluster, deployment: Deployment) {
    const name = this.containerName(deployment.bot.id, cluster.id);
    const previousName = `${name}${PREVIOUS_SUFFIX}`;

    const stale = await DockerService.findContainerId(previousName);
    if (stale !== undefined && stale !== cluster.containerId) {
      await DockerService.stopContainer(stale);
      await DockerService.removeContainer(stale);
    }

    if ((await DockerService.findContainerId(cluster.containerId)) !== undefined) {
      await DockerService.stopContainer(cluster.containerId);
      await DockerService.renameContainer(cluster.containerId, previousName);
    }

    const containerId = await this.createContainer(
      cluster,
      deployment.bot,
      deployment.containerImage,
      deployment.environment,
      deployment.proxy,
    );
    await ClusterRepository.updateContainerIdById(containerId, cluster.id);

    return containerId;
  }

  private static async restore(cluster: DeployedCluster, botId: Bot["id"]) {
    const name = this.containerName(botId, cluster.id);
    const [current, previous] = await Promise.all([
      DockerService.findContainerId(name),
      DockerService.findContainerId(cluster.containerId),
    ]);

    if (current !== undefined && current !== previous) {
      await DockerService.stopContainer(current);
      await DockerService.removeContainer(current);
    }

    await ClusterRepository.updateContainerIdById(cluster.containerId, cluster.id);
    if (previous === undefined) return;

    if (current !== previous) await DockerService.renameContainer(previous, name);
    if (cluster.desiredStatus === "RUNNING") await DockerService.startContainer(previous);
  }

  private static async rollBack(clusters: DeployedCluster[], botId: Bot["id"]) {
    let restored = true;

    for (const cluster of clusters.toReversed()) {
      this.pendingStatuses.set(cluster.id, "UPDATING");
      await this.restore(cluster, botId).catch((error: unknown) => {
        restored = false;
        console.error(`Could not roll cluster ${cluster.id} back`, error);
      });
    }

    return restored;
  }

  private static async rollOut(
    clusters: DeployedCluster[],
    deployment: Deployment,
    tag?: ContainerImage["tag"],
  ): Promise<RolloutOutcome> {
    const image = this.imageReference(deployment.containerImage);
    const replaced: DeployedCluster[] = [];

    for (const cluster of clusters) {
      replaced.push(cluster);
      this.pendingStatuses.set(cluster.id, "UPDATING");

      let containerId: ClusterRow["containerId"] | undefined;

      try {
        containerId = await this.replaceContainer(cluster, deployment);
        if (cluster.desiredStatus === "RUNNING") {
          await DockerService.startContainer(containerId);
          await DockerService.waitUntilReady(containerId, await this.readiness());
        }
        this.pendingStatuses.delete(cluster.id);
      } catch (error) {
        const logs = containerId === undefined ? [] : await AlertService.lastLogs(containerId);
        const restored = await this.rollBack(replaced, deployment.bot.id);
        if (restored) {
          await ActivityService.recordBySystem({
            action: "clusters.rollback",
            details: { image, cluster: cluster.id },
          });
        }

        const reason = this.reason(error);
        const aftermath = restored
          ? "Every cluster went back to the previous version"
          : "Some clusters could not go back to the previous version";
        await this.alert(
          AlertService.deploymentFailed(
            cluster.id,
            `Could not run ${image}: ${reason}. ${aftermath}`,
            logs,
          ),
        );

        return {
          failure: `Cluster ${cluster.id} could not run ${image}, ${reason}. ${aftermath}`,
          restored,
        };
      }
    }

    await Promise.all(
      replaced.map(({ containerId }) => DockerService.removeContainer(containerId)),
    );
    if (tag !== undefined) await ContainerImageRepository.updateTag(tag);
    await this.alert(AlertService.deployed(clusters.map(({ id }) => id)));

    return { failure: null };
  }

  public static async redeploy(tag?: ContainerImage["tag"]) {
    const { prepared, finished } = await ClusterOperationService.startOnLayout(
      async () => {
        const deployment = await this.loadDeployment(tag);
        const clusters = await ClusterRepository.findManyWithContainerId();
        this.setPending(
          clusters.map(({ id }) => id),
          "WAITING",
        );

        return { deployment, clusters };
      },
      async ({ deployment, clusters }) => {
        try {
          return await this.rollOut(clusters, deployment, tag);
        } finally {
          this.clearPending(clusters.map(({ id }) => id));
        }
      },
    );

    const { bot, containerImage } = prepared.deployment;

    return {
      clusters: await this.getAll(),
      deployed: {
        botId: bot.id,
        serverName: containerImage.serverName,
        image: containerImage.image,
        tag: containerImage.tag,
      },
      finished,
    };
  }

  public static async recover() {
    await ClusterOperationService.runOnLayout(async () => {
      const bot = await BotRepository.findFirstId();
      if (bot === null) return;

      const clusters = await ClusterRepository.findManyWithContainerId();
      const interrupted: DeployedCluster[] = [];
      for (const cluster of clusters) {
        const previous = await DockerService.findContainerId(
          `${this.containerName(bot.id, cluster.id)}${PREVIOUS_SUFFIX}`,
        );
        if (previous !== undefined) interrupted.push({ ...cluster, containerId: previous });
      }

      if (interrupted.length === 0) return;

      await this.rollBack(interrupted, bot.id);
      await ActivityService.recordBySystem({
        action: "clusters.recover",
        details: { clusters: interrupted.map(({ id }) => id) },
      });
    });
  }
}
