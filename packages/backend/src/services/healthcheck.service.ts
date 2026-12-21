import { NotFoundException } from "#exceptions/http-exceptions";
import env from "#lib/env";
import { canManage } from "#lib/roles";
import type { ContainerImage, UserRole } from "#prisma/client";
import ContainerImageRepository from "#repositories/container-image.repository";
import type {
  Healthcheck,
  HealthcheckSettings,
  HealthcheckSource,
} from "#schemas/healthcheck.schema";

import DockerService, { type ContainerHealthcheck, type Readiness } from "./docker.service";

const NANOSECONDS = 1e9;

export const HEALTHCHECK_TIMING = {
  Interval: 30 * NANOSECONDS,
  Timeout: 10 * NANOSECONDS,
  Retries: 3,
  StartInterval: 2 * NANOSECONDS,
} as const;

type HealthcheckColumns = Pick<
  ContainerImage,
  | "healthcheckCommand"
  | "healthcheckStartPeriodSeconds"
  | "readyDelaySeconds"
  | "readyTimeoutSeconds"
>;

export default class HealthcheckService {
  public static containerHealthcheck({
    healthcheckCommand,
    healthcheckStartPeriodSeconds,
  }: Pick<ContainerImage, "healthcheckCommand" | "healthcheckStartPeriodSeconds">):
    | ContainerHealthcheck
    | undefined {
    if (healthcheckCommand === null) return undefined;

    return {
      Test: ["CMD-SHELL", healthcheckCommand],
      ...HEALTHCHECK_TIMING,
      StartPeriod: healthcheckStartPeriodSeconds * NANOSECONDS,
    };
  }

  public static readiness(
    settings: Pick<ContainerImage, "readyDelaySeconds" | "readyTimeoutSeconds"> | null,
  ): Readiness {
    return {
      delayMs: (settings?.readyDelaySeconds ?? env.CLUSTER_READY_DELAY_SECONDS) * 1_000,
      timeoutMs: (settings?.readyTimeoutSeconds ?? env.CLUSTER_READY_TIMEOUT_SECONDS) * 1_000,
    };
  }

  private static settings(columns: HealthcheckColumns): HealthcheckSettings {
    return {
      command: columns.healthcheckCommand,
      startPeriodSeconds: columns.healthcheckStartPeriodSeconds,
      readyDelaySeconds: columns.readyDelaySeconds,
      readyTimeoutSeconds: columns.readyTimeoutSeconds,
    };
  }

  public static async get(role: UserRole): Promise<Healthcheck> {
    const healthcheck = await this.view();
    if (canManage(role)) return healthcheck;

    return { ...healthcheck, command: null, imageHealthcheck: null };
  }

  private static async view(): Promise<Healthcheck> {
    const saved = await ContainerImageRepository.findFirstHealthcheck();
    if (saved === null) throw new NotFoundException({ message: "Container image not found" });

    const imageHealthcheck = await DockerService.imageHealthcheck(saved);
    let source: HealthcheckSource = "NONE";
    if (saved.healthcheckCommand !== null) source = "COMMAND";
    else if (imageHealthcheck !== null) source = "IMAGE";

    return {
      ...this.settings(saved),
      source,
      imageHealthcheck,
      defaults: {
        readyDelaySeconds: env.CLUSTER_READY_DELAY_SECONDS,
        readyTimeoutSeconds: env.CLUSTER_READY_TIMEOUT_SECONDS,
      },
    };
  }

  public static async update(
    settings: HealthcheckSettings,
  ): Promise<{ healthcheck: Healthcheck; commandChanged: boolean }> {
    const previous = await ContainerImageRepository.findFirstHealthcheck();
    if (previous === null) throw new NotFoundException({ message: "Container image not found" });

    const healthcheckCommand = settings.command || null;
    const saved = await ContainerImageRepository.updateHealthcheck({
      healthcheckCommand,
      healthcheckStartPeriodSeconds: settings.startPeriodSeconds,
      readyDelaySeconds: settings.readyDelaySeconds,
      readyTimeoutSeconds: settings.readyTimeoutSeconds,
    });
    if (saved === null) throw new NotFoundException({ message: "Container image not found" });

    return {
      healthcheck: await this.view(),
      commandChanged: previous.healthcheckCommand !== healthcheckCommand,
    };
  }
}
