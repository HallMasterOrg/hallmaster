import type { Activity as ActivityRow, Prisma, User as UserRow } from "#prisma/client";
import ActivityRepository, { type ActivityActorRow } from "#repositories/activity.repository";
import {
  ACTIVITIES,
  type ActivityAction,
  type ActivityActor,
  type ActivityDetails,
  type ActivityEntry,
  type ActivityGroup,
  type ActivityPage,
  type ActivityQuery,
} from "#schemas/activity.schema";

import DiscordService from "./discord.service";

export type ActivityActorInput = { kind: "USER"; user: UserRow } | { kind: "CI" | "SYSTEM" };

export type ActivityTargetInput = { id: string | number; name?: string | null };

export type NewActivity<A extends ActivityAction = ActivityAction> = {
  actor: ActivityActorInput;
  action: A;
  target?: ActivityTargetInput;
  details?: ActivityDetails<A>;
};

const RETENTION_DAYS = 90;
const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;
const LISTED_NAMES = 5;

const ACTOR_NAMES = { CI: "CI", SYSTEM: "HallMaster" } as const;

const FALLBACK_SUMMARIES = {
  clusters: "changed the clusters",
  deploys: "changed the deployment",
  settings: "changed the settings",
  team: "changed the team",
  "sign-ins": "signed in",
} as const satisfies Record<ActivityGroup, string>;

type BulkVerb = { past: string; base: string };

type UserRoleName = ActivityDetails<"user.role">["to"];

const ROLE_NAMES = {
  OWNER: "the owner",
  ADMIN: "an admin",
  VIEWER: "a viewer",
} as const satisfies Record<UserRoleName, string>;

export default class ActivityService {
  public static userName(user: Pick<UserRow, "username" | "displayName">) {
    return user.displayName ?? user.username;
  }

  private static actorColumns(actor: ActivityActorInput) {
    if (actor.kind !== "USER") {
      return { actorKind: actor.kind, actorName: ACTOR_NAMES[actor.kind] };
    }

    return {
      actorKind: actor.kind,
      actorId: actor.user.id,
      actorName: this.userName(actor.user),
      actorAvatar: actor.user.avatar,
    };
  }

  public static async record<A extends ActivityAction>({
    actor,
    action,
    target,
    details,
  }: NewActivity<A>) {
    const safeDetails: Prisma.InputJsonObject = ACTIVITIES[action].details.parse(details ?? {});

    await ActivityRepository.create({
      ...this.actorColumns(actor),
      action,
      targetId: target === undefined ? null : String(target.id),
      targetName: target?.name ?? null,
      details: safeDetails,
    });
  }

  public static async recordBySystem<A extends ActivityAction>(
    activity: Omit<NewActivity<A>, "actor">,
  ) {
    await this.record({ ...activity, actor: { kind: "SYSTEM" } }).catch((error: unknown) => {
      console.error(`Could not record ${activity.action} in the activity log`, error);
    });
  }

  private static names(names: string[]) {
    if (names.length <= LISTED_NAMES) return names.join(", ");

    return `${names.slice(0, LISTED_NAMES).join(", ")} and ${names.length - LISTED_NAMES} more`;
  }

  private static count(count: number, noun: string) {
    return `${count} ${noun}${count === 1 ? "" : "s"}`;
  }

  private static shortImage(image: string) {
    return image.split("/").at(-1) ?? image;
  }

  private static environmentSummary({
    added,
    changed,
    removed,
  }: ActivityDetails<"bot.environment">) {
    const changes = [
      ["added", added],
      ["changed", changed],
      ["removed", removed],
    ] as const;
    const parts = changes
      .filter(([, names]) => names.length > 0)
      .map(([verb, names]) => `${verb} ${this.names(names)}`);

    return parts.length === 0
      ? "saved the environment without changes"
      : `changed the environment: ${parts.join(", ")}`;
  }

  private static clusterList(ids: number[]) {
    return `${ids.length === 1 ? "cluster" : "clusters"} ${this.names(ids.map(String))}`;
  }

  private static bulkSummary(
    { past, base }: BulkVerb,
    { clusters, failed }: ActivityDetails<"clusters.start">,
  ) {
    if (failed.length === 0) {
      return clusters.length === 0
        ? `${past} the clusters, none needed it`
        : `${past} ${this.count(clusters.length, "cluster")}`;
    }

    const failure = `could not ${base} ${this.clusterList(failed)}`;

    return clusters.length === 0
      ? failure
      : `${past} ${this.count(clusters.length, "cluster")} but ${failure}`;
  }

  private static role(role: UserRoleName) {
    return ROLE_NAMES[role];
  }

  private static teamSyncSummary({ added, viewers }: ActivityDetails<"user.team-sync">) {
    if (added.length === 0) return "synced the Discord team, nobody new to add";

    const admins = added.filter((name) => !viewers.includes(name));
    const parts = [
      admins.length === 0
        ? null
        : `${this.names(admins)} as ${admins.length === 1 ? "an admin" : "admins"}`,
      viewers.length === 0
        ? null
        : `${this.names(viewers)} as ${viewers.length === 1 ? "a viewer" : "viewers"}`,
    ].filter((part) => part !== null);

    return `synced the Discord team: added ${parts.join(" and ")}`;
  }

  private static resourcesSummary({
    memoryLimitMb,
    cpuLimit,
    failed,
  }: ActivityDetails<"bot.resources">) {
    const memory = memoryLimitMb === null ? "no memory limit" : `${memoryLimitMb} MB of memory`;
    const cpu =
      cpuLimit === null ? "no CPU limit" : `${cpuLimit} ${cpuLimit === 1 ? "core" : "cores"}`;
    const summary = `set the cluster limits to ${memory} and ${cpu}`;

    return failed.length === 0
      ? summary
      : `${summary} but could not apply them to ${this.clusterList(failed)}`;
  }

  public static summarize({
    action,
    targetId,
    targetName,
    details,
  }: Pick<ActivityRow, "targetId" | "targetName" | "details"> & {
    action: ActivityAction;
  }): string {
    const target = targetName ?? targetId ?? "someone";
    const cluster = `cluster ${targetId}`;

    switch (action) {
      case "cluster.start":
        return `started ${cluster}`;
      case "cluster.stop":
        return `stopped ${cluster}`;
      case "cluster.restart":
        return `restarted ${cluster}`;
      case "cluster.auto-restart":
        return `restarted ${cluster} after it stopped on its own`;
      case "cluster.remove":
        return `removed ${cluster}`;
      case "clusters.start":
        return this.bulkSummary(
          { past: "started", base: "start" },
          ACTIVITIES[action].details.parse(details),
        );
      case "clusters.stop":
        return this.bulkSummary(
          { past: "stopped", base: "stop" },
          ACTIVITIES[action].details.parse(details),
        );
      case "clusters.restart":
        return this.bulkSummary(
          { past: "restarted", base: "restart" },
          ACTIVITIES[action].details.parse(details),
        );
      case "clusters.layout": {
        const { clusters, shards } = ACTIVITIES[action].details.parse(details);

        return `changed the layout to ${this.count(clusters, "cluster")} and ${this.count(shards, "shard")}`;
      }
      case "clusters.redeploy":
        return "redeployed the clusters";
      case "ci.deploy":
        return `deployed ${this.shortImage(ACTIVITIES[action].details.parse(details).image)}`;
      case "clusters.rollback": {
        const { image, cluster: failed } = ACTIVITIES[action].details.parse(details);

        return `put every cluster back on the previous version, cluster ${failed} could not run ${this.shortImage(image)}`;
      }
      case "clusters.recover": {
        const { clusters } = ACTIVITIES[action].details.parse(details);

        return `put ${this.clusterList(clusters)} back on the previous version after an interrupted deploy`;
      }
      case "deployments.rollback":
        return `rolled back to ${this.shortImage(ACTIVITIES[action].details.parse(details).image)}`;
      case "deployments.auto-rollback":
        return `rolled back automatically to ${this.shortImage(ACTIVITIES[action].details.parse(details).image)} after a failed deployment`;
      case "deployments.settings":
        return ACTIVITIES[action].details.parse(details).autoRollback
          ? "turned on automatic rollback"
          : "turned off automatic rollback";
      case "bot.register":
        return "registered the bot";
      case "bot.token":
        return "changed the bot token";
      case "bot.remove":
        return "removed the bot";
      case "bot.image":
        return `changed the image to ${ACTIVITIES[action].details.parse(details).image}`;
      case "bot.environment":
        return this.environmentSummary(ACTIVITIES[action].details.parse(details));
      case "bot.resources":
        return this.resourcesSummary(ACTIVITIES[action].details.parse(details));
      case "bot.networks": {
        const { networks } = ACTIVITIES[action].details.parse(details);

        return networks.length === 0
          ? "removed the extra networks of the clusters"
          : `set the extra networks of the clusters to ${this.names(networks)}`;
      }
      case "bot.healthcheck":
        return ACTIVITIES[action].details.parse(details).commandChanged
          ? "changed the healthcheck command"
          : "updated the healthcheck timing";
      case "bot.restarts":
        return ACTIVITIES[action].details.parse(details).autoRestart
          ? "turned on the automatic restart of the clusters"
          : "turned off the automatic restart of the clusters";
      case "webhook.token":
        return "generated a new deploy webhook token";
      case "alerts.webhook.update":
        return "updated the alert webhook";
      case "alerts.webhook.remove":
        return "removed the alert webhook";
      case "alerts.webhook.test":
        return "sent a test alert to the webhook";
      case "status-page.update":
        return ACTIVITIES[action].details.parse(details).enabled
          ? "turned on the status page"
          : "turned off the status page";
      case "proxy.update": {
        const { enabled, globalLimit } = ACTIVITIES[action].details.parse(details);

        return enabled
          ? `turned on the Discord API proxy with a limit of ${this.count(globalLimit, "request")} per second`
          : "turned off the Discord API proxy";
      }
      case "proxy.upgrade":
        return `upgraded the Discord API proxy to ${this.shortImage(ACTIVITIES[action].details.parse(details).image)}`;
      case "user.add":
        return `added ${target} to the team as ${this.role(ACTIVITIES[action].details.parse(details).role)}`;
      case "user.role": {
        const { from, to } = ACTIVITIES[action].details.parse(details);

        return `made ${target} ${this.role(to)} instead of ${this.role(from)}`;
      }
      case "user.remove":
        return `removed ${target} from the team`;
      case "user.ownership":
        return `gave the ownership to ${target}`;
      case "user.team-sync":
        return this.teamSyncSummary(ACTIVITIES[action].details.parse(details));
      case "auth.login":
        return "signed in";
    }
  }

  private static toActor({ actorKind, actorId, actorName, actorAvatar }: ActivityActorRow) {
    return {
      kind: actorKind,
      id: actorId,
      name: actorName,
      avatarUrl: actorId === null ? null : DiscordService.avatarUrl(actorId, actorAvatar),
    } satisfies ActivityActor;
  }

  private static isAction(action: string): action is ActivityAction {
    return Object.hasOwn(ACTIVITIES, action);
  }

  private static toEntry(row: ActivityRow): ActivityEntry[] {
    const { id, at, action, targetId, targetName } = row;
    if (!this.isAction(action)) return [];

    const { group } = ACTIVITIES[action];
    const parsed = ACTIVITIES[action].details.safeParse(row.details);
    const details = parsed.success ? parsed.data : {};

    return [
      {
        id,
        at: at.toISOString(),
        actor: this.toActor(row),
        action,
        group,
        target: targetId === null ? null : { id: targetId, name: targetName },
        details,
        summary: parsed.success
          ? this.summarize({ action, targetId, targetName, details })
          : FALLBACK_SUMMARIES[group],
      },
    ];
  }

  private static where({ actor, group }: Pick<ActivityQuery, "actor" | "group">) {
    const actions =
      group === undefined
        ? undefined
        : Object.entries(ACTIVITIES)
            .filter(([, activity]) => activity.group === group)
            .map(([action]) => action);

    return {
      ...(actor === "CI" || actor === "SYSTEM" ? { actorKind: actor } : { actorId: actor }),
      ...(actions === undefined ? {} : { action: { in: actions } }),
    } satisfies Prisma.ActivityWhereInput;
  }

  public static async getPage({ cursor, limit, ...filters }: ActivityQuery): Promise<ActivityPage> {
    const rows = await ActivityRepository.findMany({
      where: this.where(filters),
      cursor,
      limit: limit + 1,
    });
    const page = rows.slice(0, limit);

    return {
      entries: page.flatMap((row) => this.toEntry(row)),
      nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  public static async getActors(): Promise<ActivityActor[]> {
    const actors = await ActivityRepository.findActors();

    return actors.map((actor) => this.toActor(actor));
  }

  public static async prune(now = new Date()) {
    await ActivityRepository.deleteManyBefore(
      new Date(now.getTime() - RETENTION_DAYS * DAY_MILLISECONDS),
    );
  }

  public static start() {
    const prune = () => {
      this.prune().catch((error: unknown) => {
        console.error("Could not prune the activity log", error);
      });
    };

    prune();
    const interval = setInterval(prune, DAY_MILLISECONDS);

    return () => clearInterval(interval);
  }
}
