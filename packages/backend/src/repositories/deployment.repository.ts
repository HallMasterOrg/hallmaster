import prisma from "#lib/database";
import type { Deployment } from "#prisma/client";

export default class DeploymentRepository {
  public static async create(
    data: Pick<
      Deployment,
      "botId" | "serverName" | "image" | "tag" | "source" | "userId" | "userName" | "rolledBackToId"
    >,
  ) {
    return prisma.deployment.create({ data });
  }

  public static async findById(id: Deployment["id"]) {
    return prisma.deployment.findUnique({ where: { id } });
  }

  public static async findMany(
    botId: Deployment["botId"],
    { skip, take }: { skip: number; take: number },
  ) {
    return prisma.deployment.findMany({
      where: { botId },
      orderBy: { startedAt: "desc" },
      skip,
      take,
    });
  }

  public static async count(botId: Deployment["botId"]) {
    return prisma.deployment.count({ where: { botId } });
  }

  public static async findLastSucceeded(
    where: Pick<Deployment, "botId"> & Partial<Pick<Deployment, "serverName" | "image">>,
  ) {
    return prisma.deployment.findFirst({
      where: { ...where, status: "SUCCEEDED" },
      orderBy: { startedAt: "desc" },
    });
  }

  public static async finish(
    id: Deployment["id"],
    data: Pick<Deployment, "status" | "message" | "finishedAt">,
  ) {
    return prisma.deployment.update({ where: { id }, data });
  }

  public static async failRunning(message: Deployment["message"], finishedAt: Date) {
    await prisma.deployment.updateMany({
      where: { status: "RUNNING" },
      data: { status: "FAILED", message, finishedAt },
    });
  }

  public static async prune(botId: Deployment["botId"], kept: number, liveId?: Deployment["id"]) {
    const pruned = await prisma.deployment.findMany({
      where: { botId },
      orderBy: { startedAt: "desc" },
      skip: kept,
      select: { id: true },
    });
    const ids = pruned.map(({ id }) => id).filter((id) => id !== liveId);
    if (ids.length === 0) return;

    await prisma.deployment.deleteMany({ where: { id: { in: ids } } });
  }
}
