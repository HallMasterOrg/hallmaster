import { setTimeout as sleep } from "node:timers/promises";

import { NotFoundException } from "#exceptions/http-exceptions";
import type { Alert as AlertRow, Cluster as ClusterRow } from "#prisma/client";
import AlertRepository from "#repositories/alert.repository";
import BotRepository from "#repositories/bot.repository";
import ClusterRepository from "#repositories/cluster.repository";
import type { Alert, AlertKind, AlertsQuery } from "#schemas/alert.schema";
import { ClusterLogsSchema, type ClusterLogs } from "#schemas/cluster.schema";
import type { DockerEvent } from "#schemas/docker.schema";

import AlertWebhookService from "./alert-webhook.service";
import ClusterOperationService from "./cluster-operation.service";
import DockerService from "./docker.service";

type WatchedCluster = Pick<ClusterRow, "id" | "containerId" | "desiredStatus">;
type ActiveAlert = Pick<AlertRow, "id" | "clusterId" | "kind" | "message" | "startedAt">;
type NewAlert = Pick<AlertRow, "botId" | "clusterId" | "kind" | "message" | "startedAt"> &
  Partial<Pick<AlertRow, "resolvedAt">>;

const REMOVED_MESSAGE = "Container removed outside HallMaster";
const CRASH_LOOP_EXITS = 3;
const CRASH_LOOP_WINDOW = 10 * 60_000;
const RECONCILE_INTERVAL = 30_000;
const MAX_RECONNECT_DELAY = 30_000;
const LOG_LINES = 50;
const LOG_LINE_LENGTH = 1_000;
const LOGS_RETENTION = 30 * 24 * 60 * 60_000;
const PURGE_INTERVAL = 60 * 60_000;

export default class AlertService {
  private static readonly exits = new Map<ClusterRow["id"], number[]>();
  private static queue: Promise<unknown> = Promise.resolve();

  private static exclusive<T>(task: () => Promise<T>) {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);

    return result;
  }

  private static report(error: unknown) {
    console.error("Alert monitoring failed", error);
  }

  public static async lastLogs(containerId: ClusterRow["containerId"]): Promise<ClusterLogs> {
    try {
      const logs = await DockerService.containerLogs(containerId, {
        tail: LOG_LINES,
        stdout: true,
        stderr: true,
        timestamps: true,
        follow: false,
      });

      return logs.map((log) => ({
        ...log,
        content: log.content.replaceAll("\0", "").slice(0, LOG_LINE_LENGTH),
      }));
    } catch (error) {
      this.report(error);

      return [];
    }
  }

  private static async raise(alert: NewAlert, containerId?: ClusterRow["containerId"]) {
    const logs = containerId === undefined ? [] : await this.lastLogs(containerId);
    const created = await AlertRepository.create(alert, logs);
    AlertWebhookService.alertRaised(alert.botId, created);
  }

  private static async settle(botId: string, alerts: ActiveAlert[], resolvedAt: Date) {
    await AlertRepository.resolve(
      alerts.map(({ id }) => id),
      resolvedAt,
    );

    for (const alert of alerts) {
      AlertWebhookService.alertResolved(botId, { ...alert, resolvedAt });
    }
  }

  private static toAlert({
    startedAt,
    resolvedAt,
    logs,
    ...alert
  }: Omit<AlertRow, "botId" | "shardIds"> & { logs: { alertId: string } | null }): Alert {
    return {
      ...alert,
      hasLogs: logs !== null,
      startedAt: startedAt.toISOString(),
      resolvedAt: resolvedAt?.toISOString() ?? null,
    };
  }

  public static async getAll(query: AlertsQuery): Promise<Alert[]> {
    const bot = await BotRepository.findFirstId();
    if (bot === null) return [];

    const alerts = await AlertRepository.findMany(bot.id, query);

    return alerts.map((alert) => this.toAlert(alert));
  }

  public static async getLogs(id: Alert["id"]): Promise<ClusterLogs> {
    const logs = await AlertRepository.findLogs(id);
    if (logs === null) throw new NotFoundException({ message: "Alert logs not found" });

    return ClusterLogsSchema.parse(logs.lines);
  }

  private static async purgeLogs() {
    await AlertRepository.deleteLogsBefore(new Date(Date.now() - LOGS_RETENTION));
  }

  private static recordExit(id: ClusterRow["id"], at: number) {
    const exits = [...(this.exits.get(id) ?? []), at].filter(
      (exit) => at - exit < CRASH_LOOP_WINDOW,
    );
    this.exits.set(id, exits);

    return exits.length;
  }

  private static isWatched(cluster: WatchedCluster, at: Date) {
    return (
      cluster.desiredStatus === "RUNNING" &&
      !ClusterOperationService.isBusy(cluster.id, at.getTime())
    );
  }

  private static async onExit(
    botId: string,
    cluster: WatchedCluster,
    event: DockerEvent,
    at: Date,
  ) {
    const active = await AlertRepository.findManyActive(botId, cluster.id);
    const kinds = new Set(active.map(({ kind }) => kind));
    const raise = (kind: AlertKind, message: string) =>
      this.raise(
        { botId, clusterId: cluster.id, kind, message, startedAt: at },
        cluster.containerId,
      );

    if (this.recordExit(cluster.id, at.getTime()) >= CRASH_LOOP_EXITS && !kinds.has("CRASH_LOOP")) {
      await raise(
        "CRASH_LOOP",
        `Exited ${CRASH_LOOP_EXITS} times within ${CRASH_LOOP_WINDOW / 60_000} minutes`,
      );
      return;
    }

    if (kinds.has("STOPPED") || kinds.has("CRASH_LOOP")) return;

    await raise("STOPPED", `Exited with code ${event.Actor.Attributes.exitCode}`);
  }

  private static async onRemoved(
    botId: string,
    cluster: WatchedCluster,
    active: ActiveAlert[],
    at: Date,
  ) {
    const stopped = active.find(({ kind }) => kind === "STOPPED");

    if (stopped === undefined) {
      await this.raise({
        botId,
        clusterId: cluster.id,
        kind: "STOPPED",
        message: REMOVED_MESSAGE,
        startedAt: at,
      });
    } else if (stopped.message !== REMOVED_MESSAGE) {
      await AlertRepository.updateMessage(stopped.id, REMOVED_MESSAGE);
    }

    return active.filter(({ kind }) => kind === "CRASH_LOOP");
  }

  public static async handle(event: DockerEvent) {
    return this.exclusive(async () => {
      const [bot, clusters] = await Promise.all([
        BotRepository.findFirstId(),
        ClusterRepository.findManyWithContainerId(),
      ]);
      const cluster = clusters.find(({ containerId }) => containerId === event.Actor.ID);
      if (bot === null || cluster === undefined) return;

      const at = new Date(Math.floor(event.timeNano / 1_000_000));

      switch (event.Action) {
        case "oom":
          await this.raise(
            {
              botId: bot.id,
              clusterId: cluster.id,
              kind: "OOM_KILLED",
              message: "Killed after running out of memory",
              startedAt: at,
              resolvedAt: at,
            },
            cluster.containerId,
          );
          return;
        case "start":
        case "restart": {
          const active = await AlertRepository.findManyActive(bot.id, cluster.id);
          await this.settle(
            bot.id,
            active.filter(({ kind }) => kind === "STOPPED"),
            at,
          );
          return;
        }
        case "die":
          if (this.isWatched(cluster, at)) await this.onExit(bot.id, cluster, event, at);
          return;
        case "destroy": {
          if (!this.isWatched(cluster, at)) return;

          const active = await AlertRepository.findManyActive(bot.id, cluster.id);
          const settled = await this.onRemoved(bot.id, cluster, active, at);
          await this.settle(bot.id, settled, at);
        }
      }
    });
  }

  public static async restartsExhausted(clusterId: ClusterRow["id"], restarts: number) {
    return this.exclusive(async () => {
      const bot = await BotRepository.findFirstId();
      if (bot === null) return;

      const message = `Keeps stopping, HallMaster gave up after ${restarts} restarts`;
      const active = await AlertRepository.findManyActive(bot.id, clusterId);
      const crashLoop = active.find(({ kind }) => kind === "CRASH_LOOP");

      if (crashLoop !== undefined) {
        await AlertRepository.updateMessage(crashLoop.id, message);
        return;
      }

      await this.raise({
        botId: bot.id,
        clusterId,
        kind: "CRASH_LOOP",
        message,
        startedAt: new Date(),
      });
    });
  }

  public static async deploymentFailed(
    clusterId: ClusterRow["id"],
    message: string,
    logs: ClusterLogs = [],
  ) {
    return this.exclusive(async () => {
      const bot = await BotRepository.findFirstId();
      if (bot === null) return;

      const now = new Date();
      const active = await AlertRepository.findManyActive(bot.id, clusterId);
      await AlertRepository.resolve(
        active.filter(({ kind }) => kind === "DEPLOY_FAILED").map(({ id }) => id),
        now,
      );
      const created = await AlertRepository.create(
        { botId: bot.id, clusterId, kind: "DEPLOY_FAILED", message, startedAt: now },
        logs,
      );
      AlertWebhookService.alertRaised(bot.id, created);
    });
  }

  public static async deployed(clusterIds: ClusterRow["id"][]) {
    return this.exclusive(async () => {
      const bot = await BotRepository.findFirstId();
      if (bot === null) return;

      const active = await AlertRepository.findManyActive(bot.id);
      await this.settle(
        bot.id,
        active.filter(
          ({ kind, clusterId }) =>
            kind === "DEPLOY_FAILED" && clusterId !== null && clusterIds.includes(clusterId),
        ),
        new Date(),
      );
    });
  }

  public static async shardsRecommended(recommended: number) {
    return this.exclusive(async () => {
      const bot = await BotRepository.findFirst();
      if (bot === null) return;

      const active = await AlertRepository.findFirstActiveByKind(bot.id, "MORE_SHARDS_RECOMMENDED");
      const now = new Date();

      if (bot.totalShards === 0 || recommended <= bot.totalShards) {
        if (active !== null) await this.settle(bot.id, [active], now);
        return;
      }

      const message = `Discord recommends ${recommended} shards, the bot runs ${bot.totalShards}`;

      if (active === null) {
        await this.raise({
          botId: bot.id,
          clusterId: null,
          kind: "MORE_SHARDS_RECOMMENDED",
          message,
          startedAt: now,
        });
      } else if (active.message !== message) {
        await AlertRepository.updateMessage(active.id, message);
      }
    });
  }

  private static async isSettled(containerId: string, now: Date) {
    const startedAt = await DockerService.containerStartedAt(containerId);

    return startedAt !== undefined && now.getTime() - startedAt.getTime() >= CRASH_LOOP_WINDOW;
  }

  private static async reconcileCluster(
    botId: string,
    cluster: WatchedCluster,
    state: string | undefined,
    active: ActiveAlert[],
    now: Date,
  ) {
    if (cluster.desiredStatus === "STOPPED") return active;

    if (state === "running") {
      const settled =
        active.some(({ kind }) => kind === "CRASH_LOOP") &&
        (await this.isSettled(cluster.containerId, now));

      return active.filter(({ kind }) => kind === "STOPPED" || (settled && kind === "CRASH_LOOP"));
    }

    if (ClusterOperationService.isBusy(cluster.id, now.getTime())) return [];

    if (state === undefined) return this.onRemoved(botId, cluster, active, now);

    const stopped =
      state !== "restarting" &&
      !active.some(({ kind }) => kind === "STOPPED" || kind === "CRASH_LOOP");

    if (stopped) {
      await this.raise(
        {
          botId,
          clusterId: cluster.id,
          kind: "STOPPED",
          message: `Container is ${state}`,
          startedAt: now,
        },
        cluster.containerId,
      );
    }

    return [];
  }

  public static async reconcile() {
    return this.exclusive(async () => {
      const bot = await BotRepository.findFirstId();
      if (bot === null) return;

      const [clusters, active] = await Promise.all([
        ClusterRepository.findManyWithContainerId(),
        AlertRepository.findManyActive(bot.id),
      ]);
      const states = await DockerService.containerStates(
        clusters.map(({ containerId }) => containerId),
      );
      const now = new Date();

      const orphans = active.filter(
        ({ clusterId }) => clusterId !== null && !clusters.some(({ id }) => id === clusterId),
      );
      const settled = await Promise.all(
        clusters.map((cluster) =>
          this.reconcileCluster(
            bot.id,
            cluster,
            states.get(cluster.containerId),
            active.filter(({ clusterId }) => clusterId === cluster.id),
            now,
          ),
        ),
      );

      await this.settle(bot.id, [...orphans, ...settled.flat()], now);
    });
  }

  private static async listen(signal: AbortSignal) {
    let failures = 0;

    while (!signal.aborted) {
      try {
        const events = await DockerService.streamClusterEvents(signal);
        failures = 0;
        await this.reconcile();

        for await (const event of events) {
          await this.handle(event).catch((error: unknown) => this.report(error));
        }
      } catch (error) {
        failures++;
        this.report(error);
      }

      await sleep(Math.min(1_000 * 2 ** failures, MAX_RECONNECT_DELAY), undefined, {
        signal,
      }).catch(() => undefined);
    }
  }

  public static watch() {
    const controller = new AbortController();
    const interval = setInterval(() => {
      this.reconcile().catch((error: unknown) => this.report(error));
    }, RECONCILE_INTERVAL);
    const purge = setInterval(() => {
      this.purgeLogs().catch((error: unknown) => this.report(error));
    }, PURGE_INTERVAL);

    void this.listen(controller.signal);

    return () => {
      controller.abort();
      clearInterval(interval);
      clearInterval(purge);
    };
  }
}
