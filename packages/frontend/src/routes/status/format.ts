import type {
  DiscordComponentState,
  PublicCluster,
  PublicClusterState,
  PublicIncident,
  PublicIncidentKind,
  PublicState,
  PublicUptimeDay,
} from "@hallmaster/backend/schemas";
import { isGuildId, shardOf } from "@hallmaster/backend/shards";

import formatDuration from "#lib/utils/formatDuration.ts";

export { shardRanges } from "@hallmaster/backend/shards";

export type Tone = "ok" | "warn" | "down" | "info" | "none";

export const toneText: Record<Tone, string> = {
  ok: "text-(--ok)",
  warn: "text-(--warn)",
  down: "text-(--down)",
  info: "text-(--info)",
  none: "text-(--muted)",
};

export const toneBar: Record<Tone, string> = {
  ok: "bg-(--ok-bar)",
  warn: "bg-(--warn-bar)",
  down: "bg-(--down-bar)",
  info: "bg-(--info-bar)",
  none: "bg-(--empty)",
};

export const toneFill: Record<Tone, string> = {
  ok: "bg-(--ok-fill)",
  warn: "bg-(--warn-fill)",
  down: "bg-(--down-fill)",
  info: "bg-(--info-fill)",
  none: "bg-(--faint)",
};

export const toneSoft: Record<Tone, string> = {
  ok: "bg-(--ok-soft) text-(--ok)",
  warn: "bg-(--warn-soft) text-(--warn)",
  down: "bg-(--down-soft) text-(--down)",
  info: "bg-(--info-soft) text-(--info)",
  none: "bg-(--empty) text-(--muted)",
};

export const toneDot: Record<Tone, string> = {
  ok: "bg-(--ok)",
  warn: "bg-(--warn)",
  down: "bg-(--down)",
  info: "bg-(--info)",
  none: "bg-(--faint)",
};

export const toneBorder: Record<Tone, string> = {
  ok: "border-(--ok)",
  warn: "border-(--warn)",
  down: "border-(--down)",
  info: "border-(--info)",
  none: "border-(--line)",
};

export const clusterStates: Record<
  PublicClusterState,
  { label: string; sentence: string; tone: Tone }
> = {
  OPERATIONAL: { label: "Online", sentence: "online", tone: "ok" },
  DEGRADED: { label: "Recovering", sentence: "recovering", tone: "warn" },
  OUTAGE: { label: "Offline", sentence: "offline", tone: "down" },
  MAINTENANCE: { label: "Maintenance", sentence: "under maintenance", tone: "info" },
};

export const discordStates: Record<DiscordComponentState, { label: string; tone: Tone }> = {
  OPERATIONAL: { label: "Operational", tone: "ok" },
  DEGRADED: { label: "Degraded performance", tone: "warn" },
  PARTIAL_OUTAGE: { label: "Partial outage", tone: "down" },
  MAJOR_OUTAGE: { label: "Major outage", tone: "down" },
  MAINTENANCE: { label: "Maintenance", tone: "info" },
};

export const stateTones: Record<PublicState, Tone> = {
  OPERATIONAL: "ok",
  DEGRADED: "warn",
  PARTIAL_OUTAGE: "down",
  MAJOR_OUTAGE: "down",
  MAINTENANCE: "info",
  UNKNOWN: "none",
};

export const incidentTones: Record<PublicIncidentKind, Tone> = {
  STOPPED: "down",
  CRASH_LOOP: "down",
  OOM_KILLED: "warn",
  DEPLOY_FAILED: "warn",
};

const DAY = 86_400_000;

const dayFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
  year: "numeric",
});

const timeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const shortDayFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
});

export function clusterName(id: number) {
  return `Cluster ${String(id).padStart(2, "0")}`;
}

export function formatDay(date: string | number) {
  return dayFormat.format(typeof date === "string" ? Date.parse(date) : date);
}

export function dayKey(time: number) {
  return new Date(Math.floor(time / DAY) * DAY).toISOString().slice(0, 10);
}

export function formatUptime(uptime: number) {
  const percentage = Math.floor(uptime * 10_000) / 100;

  return `${percentage.toFixed(percentage === 100 ? 0 : 2)} %`;
}

export function dayTone({ uptime, maintenance }: PublicUptimeDay): Tone {
  if (uptime === null) return maintenance ? "info" : "none";
  if (uptime === 1) return "ok";

  return uptime >= 0.95 ? "warn" : "down";
}

export function incidentDuration({ startedAt, resolvedAt }: PublicIncident, now: number) {
  const duration = (resolvedAt === null ? now : Date.parse(resolvedAt)) - Date.parse(startedAt);

  return formatDuration(duration < 60_000 ? duration : duration - (duration % 60_000));
}

export function incidentTime(incident: PublicIncident) {
  const startedAt = Date.parse(incident.startedAt);
  const start = `${shortDayFormat.format(startedAt)}, ${timeFormat.format(startedAt)}`;

  if (incident.resolvedAt === null || incident.resolvedAt === incident.startedAt) {
    return `${start} UTC`;
  }

  const resolvedAt = Date.parse(incident.resolvedAt);
  const sameDay = dayKey(startedAt) === dayKey(resolvedAt);
  const end = sameDay
    ? timeFormat.format(resolvedAt)
    : `${shortDayFormat.format(resolvedAt)}, ${timeFormat.format(resolvedAt)}`;

  return `${start} – ${end} UTC`;
}

export function overlapsDay(incident: PublicIncident, date: string, now: number) {
  const day = Date.parse(date);
  const startedAt = Date.parse(incident.startedAt);
  const resolvedAt = incident.resolvedAt === null ? now : Date.parse(incident.resolvedAt);

  return startedAt < day + DAY && resolvedAt >= day;
}

export function formatMoment(time: string) {
  const at = Date.parse(time);

  return `${shortDayFormat.format(at)}, ${timeFormat.format(at)} UTC`;
}

export function lookupServer(value: string, clusters: PublicCluster[], totalShards: number) {
  const guildId = value.trim();
  const shard = shardOf(guildId, totalShards);
  const cluster =
    shard === null ? undefined : clusters.find(({ shardIds }) => shardIds.includes(shard));

  return { guildId, valid: isGuildId(guildId), shard, cluster };
}

export type ServerLookupResult = ReturnType<typeof lookupServer>;

export function formatAgo(time: string, now: number) {
  const seconds = Math.max(0, Math.round((now - Date.parse(time)) / 1_000));

  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds} s ago`;

  return `${Math.floor(seconds / 60)} min ago`;
}
