import { NotFoundException } from "#exceptions/http-exceptions";
import env from "#lib/env";
import { shardRanges } from "#lib/shards";
import type { Alert as AlertRow, Cluster as ClusterRow } from "#prisma/client";
import AlertRepository from "#repositories/alert.repository";
import BotRepository from "#repositories/bot.repository";
import ClusterRepository from "#repositories/cluster.repository";
import StatusPageRepository from "#repositories/status-page.repository";
import type { BotDiscordProfile } from "#schemas/bot.schema";
import type { Cluster } from "#schemas/cluster.schema";
import {
  PublicIncidentKindSchema,
  PublicStatusSchema,
  type PublicClusterState,
  type PublicIncident,
  type PublicIncidentKind,
  type PublicState,
  type PublicStatus,
  type PublicUptimeDay,
  type StatusPageSettings,
  type UpdateStatusPage,
} from "#schemas/status-page.schema";

import ClusterService from "./cluster.service";
import DiscordStatusService from "./discord-status.service";
import DiscordService from "./discord.service";

type AlertOutline = Pick<AlertRow, "clusterId" | "kind" | "shardIds" | "startedAt" | "resolvedAt">;
type IncidentAlert = AlertOutline & { clusterId: number; kind: PublicIncidentKind };
type ClusterHistory = Pick<ClusterRow, "shardIds" | "createdAt" | "stoppedAt">;
type ObservedCluster = Pick<Cluster, "status"> &
  Pick<ClusterRow, "desiredStatus"> & { running: boolean };
type Interval = { start: number; end: number };
type Span = {
  key: string;
  shardIds: number[];
  kinds: Set<PublicIncidentKind>;
  start: number;
  end: number | null;
};
type CachedProfile = { token: string; until: number; profile: BotDiscordProfile | null };

const DAY = 86_400_000;
const HISTORY_DAYS = 90;
const CACHE_TTL = env.STATUS_PAGE_CACHE_SECONDS * 1_000;
const FAILURE_TTL = 5_000;
const PROFILE_TTL = 60 * 60_000;
const PROFILE_RETRY = 5 * 60_000;

const OUTAGES = new Set<PublicIncidentKind>(["STOPPED", "CRASH_LOOP"]);
const PRIORITY: PublicIncidentKind[] = ["OOM_KILLED", "CRASH_LOOP", "DEPLOY_FAILED", "STOPPED"];

const TITLES: Record<
  PublicIncidentKind,
  (shards: string, one: boolean, ongoing: boolean) => string
> = {
  STOPPED: (shards, one, ongoing) => `${shards} ${verb(one, ongoing)} offline`,
  CRASH_LOOP: (shards, one, ongoing) => `${shards} ${verb(one, ongoing)} restarting repeatedly`,
  OOM_KILLED: (shards) => `${shards} ran out of memory`,
  DEPLOY_FAILED: (shards) => `An update failed on ${shards.toLowerCase()}`,
};

function verb(one: boolean, ongoing: boolean) {
  if (ongoing) return one ? "is" : "are";

  return one ? "was" : "were";
}

const DEFAULT_SETTINGS: StatusPageSettings = { enabled: false, name: null, description: null };

export default class StatusPageService {
  private static cache: { until: number; status: Promise<PublicStatus | null> } | null = null;
  private static cachedProfile: CachedProfile | null = null;

  private static async botId() {
    const bot = await BotRepository.findFirstId();
    if (bot === null) throw new NotFoundException({ message: "Bot not found" });

    return bot.id;
  }

  public static async getSettings(): Promise<StatusPageSettings> {
    return (await StatusPageRepository.find(await this.botId())) ?? DEFAULT_SETTINGS;
  }

  public static async updateSettings({
    enabled,
    name,
    description,
  }: UpdateStatusPage): Promise<StatusPageSettings> {
    const settings = await StatusPageRepository.upsert(await this.botId(), {
      enabled,
      name: name || null,
      description: description || null,
    });
    this.cache = null;

    return settings;
  }

  public static async getPublic(now = Date.now()): Promise<PublicStatus> {
    if (this.cache === null || now >= this.cache.until) {
      const started = Date.now();
      const status = this.build(new Date(now));
      const cache = { until: now + CACHE_TTL, status };
      this.cache = cache;
      void status.catch(() => {
        cache.until = Math.min(cache.until, now + Date.now() - started + FAILURE_TTL);
      });
    }

    const status = await this.cache.status;
    if (status === null) throw new NotFoundException({ message: "Route not found" });

    return status;
  }

  private static async profile(token: string) {
    const now = Date.now();
    if (this.cachedProfile?.token === token && now < this.cachedProfile.until) {
      return this.cachedProfile.profile;
    }

    const profile = await DiscordService.getBotProfile(token).catch(() => null);
    this.cachedProfile = {
      token,
      until: now + (profile === null ? PROFILE_RETRY : PROFILE_TTL),
      profile,
    };

    return profile;
  }

  private static async build(now: Date): Promise<PublicStatus | null> {
    const bot = await BotRepository.findFirstIdTokenAndTotalShards();
    if (bot === null) return null;

    const settings = await StatusPageRepository.find(bot.id);
    if (!settings?.enabled) return null;

    const [clusters, histories, alerts, profile, discord] = await Promise.all([
      ClusterService.getAllObserved(),
      ClusterRepository.findMany(),
      AlertRepository.findManyOutline(bot.id, new Date(this.historyStart(now.getTime()))),
      this.profile(bot.token),
      DiscordStatusService.getPlatformStatus().catch(() => null),
    ]);
    const outlines = alerts.filter(
      (alert): alert is IncidentAlert =>
        alert.clusterId !== null && PublicIncidentKindSchema.safeParse(alert.kind).success,
    );

    const publicClusters = clusters.map((cluster) => {
      const history = histories.find(({ id }) => id === cluster.id);
      const stoppedAt = history?.stoppedAt ?? null;
      const open = outlines.filter(
        ({ clusterId, kind, resolvedAt }) =>
          clusterId === cluster.id && resolvedAt === null && OUTAGES.has(kind),
      );
      const state = this.clusterState(
        { ...cluster, desiredStatus: history?.desiredStatus ?? "RUNNING" },
        open,
      );
      const since = state === "MAINTENANCE" ? stoppedAt : (open.at(0)?.startedAt ?? null);

      return {
        id: cluster.id,
        shardIds: cluster.shardIds,
        state,
        since: state === "OPERATIONAL" ? null : (since?.toISOString() ?? null),
      };
    });
    const { days, uptime } = this.uptime(outlines, histories, bot.totalShards, now);

    return PublicStatusSchema.parse({
      name: settings.name ?? profile?.displayName ?? profile?.name ?? "Status",
      description: settings.description,
      avatarUrl: profile?.avatarUrl ?? null,
      state: this.state(publicClusters.map(({ state }) => state)),
      totalShards: bot.totalShards,
      updatedAt: now.toISOString(),
      uptime,
      days,
      clusters: publicClusters,
      incidents: this.incidents(outlines),
      discord,
    });
  }

  private static historyStart(now: number) {
    return Math.floor(now / DAY) * DAY - (HISTORY_DAYS - 1) * DAY;
  }

  private static merge(intervals: Interval[]) {
    const merged: Interval[] = [];

    for (const interval of intervals.toSorted((a, b) => a.start - b.start)) {
      const last = merged.at(-1);
      if (last !== undefined && interval.start <= last.end) {
        last.end = Math.max(last.end, interval.end);
      } else {
        merged.push({ ...interval });
      }
    }

    return merged;
  }

  private static overlap(intervals: Interval[], from: number, to: number) {
    return intervals.reduce(
      (total, { start, end }) => total + Math.max(0, Math.min(to, end) - Math.max(from, start)),
      0,
    );
  }

  public static uptime(
    alerts: IncidentAlert[],
    clusters: ClusterHistory[],
    totalShards: number,
    now: Date,
  ): { days: PublicUptimeDay[]; uptime: number | null } {
    const end = now.getTime();
    const since = Math.min(...clusters.map(({ createdAt }) => createdAt.getTime()));
    const stoppedAt = new Map(
      clusters.flatMap(({ shardIds, stoppedAt }) =>
        stoppedAt === null ? [] : shardIds.map((shard) => [shard, stoppedAt.getTime()] as const),
      ),
    );
    const planned = [...stoppedAt.values()].map((start) => ({ start, end }));
    const outages = new Map<number, Interval[]>();

    for (const { kind, shardIds, startedAt, resolvedAt } of alerts) {
      if (!OUTAGES.has(kind)) continue;

      for (const shard of shardIds) {
        if (shard >= totalShards) continue;

        const start = startedAt.getTime();
        const stop = Math.min(resolvedAt?.getTime() ?? end, stoppedAt.get(shard) ?? end);
        if (stop > start) outages.set(shard, [...(outages.get(shard) ?? []), { start, end: stop }]);
      }
    }

    const downtime = [...outages.values()].map((intervals) => this.merge(intervals));
    const ratio = (from: number, to: number) => {
      const available = totalShards * Math.max(0, to - from) - this.overlap(planned, from, to);
      const down = downtime.reduce((total, shard) => total + this.overlap(shard, from, to), 0);

      return available > 0 ? Math.max(0, 1 - down / available) : null;
    };
    const first = this.historyStart(end);

    const days = Array.from({ length: HISTORY_DAYS }, (_, index) => {
      const day = first + index * DAY;
      const from = Math.max(day, since);
      const to = Math.min(day + DAY, end);

      return {
        date: new Date(day).toISOString().slice(0, 10),
        uptime: ratio(from, to),
        maintenance: from < to && this.overlap(planned, from, to) > 0,
      };
    });

    return { days, uptime: ratio(Math.max(first, since), end) };
  }

  public static incidents(alerts: IncidentAlert[]): PublicIncident[] {
    const spans: Span[] = [];
    const keyed = alerts.map((alert) => ({
      ...alert,
      key: `${alert.clusterId}:${alert.shardIds.join(",")}`,
    }));
    const ordered = keyed.toSorted(
      (a, b) => a.key.localeCompare(b.key) || a.startedAt.getTime() - b.startedAt.getTime(),
    );

    for (const { key, shardIds, kind, startedAt, resolvedAt } of ordered) {
      const start = startedAt.getTime();
      const end = OUTAGES.has(kind) ? (resolvedAt?.getTime() ?? null) : start;
      const last = spans.at(-1);

      if (last?.key === key && (last.end === null || start <= last.end)) {
        last.kinds.add(kind);
        last.end = last.end === null || end === null ? null : Math.max(last.end, end);
      } else {
        spans.push({ key, shardIds, kinds: new Set([kind]), start, end });
      }
    }

    return spans
      .map(({ key, shardIds, kinds, start, end }) => {
        const kind = PRIORITY.find((candidate) => kinds.has(candidate)) ?? "STOPPED";
        const shards = shardIds.length === 0 ? "A cluster" : shardRanges(shardIds);

        return {
          id: `${key}-${start}`,
          kind,
          shardIds,
          title: TITLES[kind](shards, shardIds.length <= 1, end === null),
          startedAt: new Date(start).toISOString(),
          resolvedAt: end === null ? null : new Date(end).toISOString(),
        };
      })
      .toSorted((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  public static clusterState(
    { status, desiredStatus, running }: ObservedCluster,
    alerts: IncidentAlert[],
  ): PublicClusterState {
    const failing = alerts.some(({ kind, resolvedAt }) => resolvedAt === null && OUTAGES.has(kind));

    switch (status) {
      case "STOPPED":
        return "MAINTENANCE";
      case "ERROR":
        return "OUTAGE";
      case "RUNNING":
        return failing ? "DEGRADED" : "OPERATIONAL";
      case "WAITING":
        if (desiredStatus === "STOPPED") return "MAINTENANCE";
        if (running) return failing ? "DEGRADED" : "OPERATIONAL";

        return "DEGRADED";
      case "STARTING":
      case "UPDATING":
        return "DEGRADED";
    }
  }

  public static state(states: PublicClusterState[]): PublicState {
    const watched = states.filter((state) => state !== "MAINTENANCE");
    const down = watched.filter((state) => state === "OUTAGE").length;

    if (states.length === 0) return "UNKNOWN";
    if (watched.length > 0 && down === watched.length) return "MAJOR_OUTAGE";
    if (down > 0) return "PARTIAL_OUTAGE";
    if (watched.includes("DEGRADED")) return "DEGRADED";
    if (watched.length < states.length) return "MAINTENANCE";

    return "OPERATIONAL";
  }
}
