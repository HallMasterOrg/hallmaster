import { ConflictException } from "#exceptions/http-exceptions";
import prisma from "#lib/database";
import type { ContainerImage } from "#prisma/client";

import BotRepository from "./bot.repository";

export default class ContainerImageRepository {
  private static readonly DEFAULT_SELECT = {
    serverName: true,
    image: true,
    tag: true,
    username: true,
    password: true,
  } as const;

  private static readonly DEPLOYMENT_SELECT = {
    ...this.DEFAULT_SELECT,
    memoryLimitMb: true,
    cpuLimit: true,
    healthcheckCommand: true,
    healthcheckStartPeriodSeconds: true,
    networks: true,
  } as const;

  private static readonly HEALTHCHECK_SELECT = {
    serverName: true,
    image: true,
    tag: true,
    username: true,
    password: true,
    healthcheckCommand: true,
    healthcheckStartPeriodSeconds: true,
    readyDelaySeconds: true,
    readyTimeoutSeconds: true,
  } as const;

  public static async count() {
    return prisma.containerImage.count();
  }

  public static async create(
    data: Pick<ContainerImage, "image" | "tag" | "serverName" | "username" | "password">,
  ) {
    const bot = await BotRepository.findFirstId();
    if (bot === null) return null;

    if (await this.count())
      throw new ConflictException({ message: "A container image is already registered" });

    return prisma.containerImage.create({
      data: {
        ...data,
        botId: bot.id,
      },
      select: {
        image: true,
        serverName: true,
        tag: true,
        username: true,
      },
    });
  }

  public static async findFirst() {
    return prisma.containerImage.findFirst({
      select: this.DEPLOYMENT_SELECT,
    });
  }

  public static async findFirstId() {
    return prisma.containerImage.findFirst({ select: { id: true } });
  }

  public static async findFirstAutoRollback() {
    return prisma.containerImage.findFirst({ select: { autoRollback: true } });
  }

  public static async updateAutoRollback(autoRollback: ContainerImage["autoRollback"]) {
    const containerImage = await this.findFirstId();
    if (containerImage === null) return null;

    return prisma.containerImage.update({
      data: { autoRollback },
      where: { id: containerImage.id },
      select: { autoRollback: true },
    });
  }

  public static async findFirstAutoRestart() {
    return prisma.containerImage.findFirst({ select: { autoRestart: true } });
  }

  public static async updateAutoRestart(autoRestart: ContainerImage["autoRestart"]) {
    const containerImage = await this.findFirstId();
    if (containerImage === null) return null;

    return prisma.containerImage.update({
      data: { autoRestart },
      where: { id: containerImage.id },
      select: { autoRestart: true },
    });
  }

  public static async updateTag(tag: ContainerImage["tag"]) {
    const containerImage = await this.findFirstId();
    if (containerImage === null) return null;

    return prisma.containerImage.update({
      data: { tag },
      where: { id: containerImage.id },
      select: this.DEFAULT_SELECT,
    });
  }

  public static async update(
    data: Pick<ContainerImage, "image" | "tag" | "serverName" | "username" | "password">,
  ) {
    const containerImage = await this.findFirstId();
    if (containerImage === null) return null;

    return prisma.containerImage.update({
      data,
      where: {
        id: containerImage.id,
      },
      select: this.DEFAULT_SELECT,
    });
  }

  public static async findFirstResources() {
    return prisma.containerImage.findFirst({
      select: { botId: true, memoryLimitMb: true, cpuLimit: true },
    });
  }

  public static async updateResources(data: Pick<ContainerImage, "memoryLimitMb" | "cpuLimit">) {
    const containerImage = await this.findFirstId();
    if (containerImage === null) return null;

    return prisma.containerImage.update({
      data,
      where: { id: containerImage.id },
      select: { memoryLimitMb: true, cpuLimit: true },
    });
  }

  public static async findFirstNetworks() {
    return prisma.containerImage.findFirst({ select: { networks: true } });
  }

  public static async updateNetworks(networks: ContainerImage["networks"]) {
    const containerImage = await this.findFirstId();
    if (containerImage === null) return null;

    return prisma.containerImage.update({
      data: { networks },
      where: { id: containerImage.id },
      select: { networks: true },
    });
  }

  public static async findFirstHealthcheck() {
    return prisma.containerImage.findFirst({ select: this.HEALTHCHECK_SELECT });
  }

  public static async findFirstReadiness() {
    return prisma.containerImage.findFirst({
      select: { readyDelaySeconds: true, readyTimeoutSeconds: true },
    });
  }

  public static async updateHealthcheck(
    data: Pick<
      ContainerImage,
      | "healthcheckCommand"
      | "healthcheckStartPeriodSeconds"
      | "readyDelaySeconds"
      | "readyTimeoutSeconds"
    >,
  ) {
    const containerImage = await this.findFirstId();
    if (containerImage === null) return null;

    return prisma.containerImage.update({
      data,
      where: { id: containerImage.id },
      select: this.HEALTHCHECK_SELECT,
    });
  }
}
