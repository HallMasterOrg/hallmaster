import prisma from "#lib/database";
import type { StatusPage } from "#prisma/client";

type Settings = Pick<StatusPage, "enabled" | "name" | "description">;

export default class StatusPageRepository {
  private static readonly DEFAULT_SELECT = {
    enabled: true,
    name: true,
    description: true,
  } as const;

  public static async find(botId: StatusPage["botId"]) {
    return prisma.statusPage.findUnique({ where: { botId }, select: this.DEFAULT_SELECT });
  }

  public static async upsert(botId: StatusPage["botId"], data: Settings) {
    return prisma.statusPage.upsert({
      where: { botId },
      create: { botId, ...data },
      update: data,
      select: this.DEFAULT_SELECT,
    });
  }
}
