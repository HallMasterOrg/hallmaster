import prisma from "#lib/database";
import type { Cluster } from "#prisma/client";

export default class ClusterRepository {
  private static readonly DEFAULT_SELECT = {
    id: true,
    shardIds: true,
    desiredStatus: true,
  } as const;

  public static async findFirstContainerIdById(id: Cluster["id"]) {
    return prisma.cluster.findFirst({
      where: { id },
      select: {
        containerId: true,
      },
    });
  }

  public static async findFirstWithContainerIdById(id: Cluster["id"]) {
    return prisma.cluster.findFirst({
      where: { id },
      select: { ...this.DEFAULT_SELECT, containerId: true },
    });
  }

  public static async updateContainerIdById(
    containerId: Cluster["containerId"],
    id: Cluster["id"],
  ) {
    const cluster = await this.findFirstBotIdById(id);
    if (cluster === null) return null;

    return prisma.cluster.update({
      data: { containerId },
      where: { botId_id: { botId: cluster.botId, id } },
      select: this.DEFAULT_SELECT,
    });
  }

  public static async create(
    data: Pick<Cluster, "id" | "desiredStatus" | "shardIds" | "botId" | "containerId"> &
      Partial<Pick<Cluster, "createdAt" | "stoppedAt">>,
  ) {
    return prisma.cluster.create({
      data,
      select: this.DEFAULT_SELECT,
    });
  }

  private static stoppedAt(
    desiredStatus: Cluster["desiredStatus"],
    current: Pick<Cluster, "stoppedAt">,
  ) {
    return desiredStatus === "STOPPED" ? (current.stoppedAt ?? new Date()) : null;
  }

  public static async findFirstBotIdById(id: Cluster["id"]) {
    return prisma.cluster.findFirst({
      where: {
        id,
      },
      select: { botId: true },
    });
  }

  public static async findFirstShardIdsById(id: Cluster["id"]) {
    return prisma.cluster.findFirst({
      where: { id },
      select: { shardIds: true },
    });
  }

  public static async updateDesiredStatusById(
    desiredStatus: Cluster["desiredStatus"],
    id: Cluster["id"],
  ) {
    const cluster = await prisma.cluster.findFirst({
      where: { id },
      select: { botId: true, stoppedAt: true },
    });
    if (cluster === null) return null;

    return prisma.cluster.update({
      data: {
        desiredStatus,
        stoppedAt: this.stoppedAt(desiredStatus, cluster),
      },
      where: { botId_id: { botId: cluster.botId, id } },
      select: this.DEFAULT_SELECT,
    });
  }

  public static async deleteById(id: Cluster["id"]) {
    const cluster = await this.findFirstBotIdById(id);
    if (cluster === null) return null;

    return prisma.cluster.delete({
      where: { botId_id: { botId: cluster.botId, id } },
      select: this.DEFAULT_SELECT,
    });
  }

  public static async findMany() {
    return prisma.cluster.findMany({
      select: { ...this.DEFAULT_SELECT, createdAt: true, stoppedAt: true },
      orderBy: { id: "asc" },
    });
  }

  public static async findManyWithContainerId() {
    return prisma.cluster.findMany({
      select: { ...this.DEFAULT_SELECT, containerId: true },
      orderBy: { id: "asc" },
    });
  }

  public static async findManyId() {
    return prisma.cluster.findMany({ select: { id: true }, orderBy: { id: "asc" } });
  }

  public static async findManyIdAndContainerId() {
    return prisma.cluster.findMany({ select: { id: true, containerId: true } });
  }

  public static async findManyIdBotIdAndContainerId() {
    return prisma.cluster.findMany({ select: { id: true, botId: true, containerId: true } });
  }

  public static async updateManyDesiredStatusById(
    desiredStatus: Cluster["desiredStatus"],
    ids: Cluster["id"][],
  ) {
    return prisma.cluster.updateMany({
      data: { desiredStatus, stoppedAt: this.stoppedAt(desiredStatus, { stoppedAt: null }) },
      where: { id: { in: ids }, desiredStatus: { not: desiredStatus } },
    });
  }

  public static async deleteManyById(ids: Cluster["id"][]) {
    return prisma.cluster.deleteMany({ where: { id: { in: ids } } });
  }
}
