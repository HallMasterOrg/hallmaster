import prisma from "#lib/database";
import type { ProxySettings } from "#prisma/client";

type Settings = Pick<ProxySettings, "enabled" | "globalLimit">;

export default class ProxySettingsRepository {
  public static async find() {
    return prisma.proxySettings.findUnique({ where: { id: 1 } });
  }

  public static async upsert(data: Settings, adminToken: ProxySettings["adminToken"]) {
    return prisma.proxySettings.upsert({
      where: { id: 1 },
      create: { ...data, adminToken },
      update: data,
    });
  }
}
