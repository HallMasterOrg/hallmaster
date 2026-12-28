import prisma from "#lib/database";
import type { Alert } from "#prisma/client";
import type { ClusterLogs } from "#schemas/cluster.schema";

export default class AlertRepository {
  private static readonly DEFAULT_SELECT = {
    id: true,
    clusterId: true,
    kind: true,
    message: true,
    startedAt: true,
    resolvedAt: true,
  } as const;

  public static async create(
    data: Pick<Alert, "botId" | "clusterId" | "kind" | "message" | "startedAt"> &
      Partial<Pick<Alert, "resolvedAt">>,
    logs: ClusterLogs = [],
  ) {
    const cluster =
      data.clusterId === null
        ? null
        : await prisma.cluster.findUnique({
            where: { botId_id: { botId: data.botId, id: data.clusterId } },
            select: { shardIds: true },
          });

    return prisma.alert.create({
      data: {
        ...data,
        shardIds: cluster?.shardIds ?? [],
        logs: logs.length === 0 ? undefined : { create: { lines: logs } },
      },
      select: this.DEFAULT_SELECT,
    });
  }

  public static async findManyActive(botId: Alert["botId"], clusterId?: Alert["clusterId"]) {
    return prisma.alert.findMany({
      where: { botId, clusterId, resolvedAt: null },
      select: this.DEFAULT_SELECT,
    });
  }

  public static async findFirstActiveByKind(botId: Alert["botId"], kind: Alert["kind"]) {
    return prisma.alert.findFirst({
      where: { botId, kind, resolvedAt: null },
      select: this.DEFAULT_SELECT,
    });
  }

  public static async findMany(
    botId: Alert["botId"],
    { active, limit }: { active?: boolean; limit: number },
  ) {
    return prisma.alert.findMany({
      where: {
        botId,
        ...(active === undefined ? {} : { resolvedAt: active ? null : { not: null } }),
      },
      select: { ...this.DEFAULT_SELECT, logs: { select: { alertId: true } } },
      orderBy: [{ resolvedAt: { sort: "desc", nulls: "first" } }, { startedAt: "desc" }],
      take: limit,
    });
  }

  public static async findManyOutline(botId: Alert["botId"], since: Date) {
    return prisma.alert.findMany({
      where: { botId, OR: [{ resolvedAt: null }, { resolvedAt: { gte: since } }] },
      select: { clusterId: true, kind: true, shardIds: true, startedAt: true, resolvedAt: true },
      orderBy: { startedAt: "asc" },
    });
  }

  public static async findLogs(id: Alert["id"]) {
    return prisma.alertLogs.findUnique({ where: { alertId: id }, select: { lines: true } });
  }

  public static async deleteLogsBefore(date: Date) {
    await prisma.alertLogs.deleteMany({ where: { alert: { startedAt: { lt: date } } } });
  }

  public static async updateMessage(id: Alert["id"], message: Alert["message"]) {
    await prisma.alert.update({ where: { id }, data: { message } });
  }

  public static async resolve(ids: Alert["id"][], resolvedAt: Date) {
    if (ids.length === 0) return;

    await prisma.alert.updateMany({ where: { id: { in: ids } }, data: { resolvedAt } });
  }
}
