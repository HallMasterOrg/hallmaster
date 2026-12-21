import { beforeEach, describe, expect, it, vi } from "vitest";

import ContainerImageRepository from "#repositories/container-image.repository";
import DockerService from "#services/docker.service";
import HealthcheckService from "#services/healthcheck.service";

vi.mock("#lib/env", () => ({
  default: { CLUSTER_READY_DELAY_SECONDS: 10, CLUSTER_READY_TIMEOUT_SECONDS: 300 },
}));

vi.mock("#repositories/container-image.repository", () => ({
  default: {
    findFirstHealthcheck: vi.fn(),
    updateHealthcheck: vi.fn(),
  },
}));

vi.mock("#services/docker.service", () => ({
  default: {
    imageHealthcheck: vi.fn(),
  },
}));

const saved = {
  serverName: "docker.io",
  image: "library/bot",
  tag: "latest",
  username: null,
  password: null,
  healthcheckCommand: "test -f /tmp/healthy",
  healthcheckStartPeriodSeconds: 90,
  readyDelaySeconds: null,
  readyTimeoutSeconds: 600,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(ContainerImageRepository.findFirstHealthcheck).mockResolvedValue(saved);
  vi.mocked(ContainerImageRepository.updateHealthcheck).mockResolvedValue(saved);
  vi.mocked(DockerService.imageHealthcheck).mockResolvedValue(null);
});

describe("container healthcheck", () => {
  it("runs the command with the shell, checking every 2 seconds while the cluster connects", () => {
    expect(
      HealthcheckService.containerHealthcheck({
        healthcheckCommand: "test -f /tmp/healthy",
        healthcheckStartPeriodSeconds: 90,
      }),
    ).toEqual({
      Test: ["CMD-SHELL", "test -f /tmp/healthy"],
      Interval: 30_000_000_000,
      Timeout: 10_000_000_000,
      Retries: 3,
      StartPeriod: 90_000_000_000,
      StartInterval: 2_000_000_000,
    });
  });

  it("keeps the image's healthcheck without a command", () => {
    expect(
      HealthcheckService.containerHealthcheck({
        healthcheckCommand: null,
        healthcheckStartPeriodSeconds: 90,
      }),
    ).toBeUndefined();
  });
});

describe("readiness", () => {
  it("uses the configured delay and timeout", () => {
    expect(
      HealthcheckService.readiness({ readyDelaySeconds: 5, readyTimeoutSeconds: 120 }),
    ).toEqual({ delayMs: 5_000, timeoutMs: 120_000 });
  });

  it("falls back to the server defaults", () => {
    expect(
      HealthcheckService.readiness({ readyDelaySeconds: null, readyTimeoutSeconds: 120 }),
    ).toEqual({ delayMs: 10_000, timeoutMs: 120_000 });
    expect(HealthcheckService.readiness(null)).toEqual({ delayMs: 10_000, timeoutMs: 300_000 });
  });
});

describe("healthcheck settings", () => {
  it("tells the saved settings, the image's HEALTHCHECK and the defaults", async () => {
    vi.mocked(DockerService.imageHealthcheck).mockResolvedValue("node healthcheck.js");

    await expect(HealthcheckService.get("ADMIN")).resolves.toEqual({
      command: "test -f /tmp/healthy",
      source: "COMMAND",
      startPeriodSeconds: 90,
      readyDelaySeconds: null,
      readyTimeoutSeconds: 600,
      imageHealthcheck: "node healthcheck.js",
      defaults: { readyDelaySeconds: 10, readyTimeoutSeconds: 300 },
    });
    expect(DockerService.imageHealthcheck).toHaveBeenCalledWith(saved);
  });

  it("tells a viewer where the healthcheck comes from, without its command", async () => {
    vi.mocked(DockerService.imageHealthcheck).mockResolvedValue("node healthcheck.js");

    await expect(HealthcheckService.get("VIEWER")).resolves.toMatchObject({
      command: null,
      source: "COMMAND",
      imageHealthcheck: null,
      startPeriodSeconds: 90,
      readyTimeoutSeconds: 600,
    });
  });

  it.each([
    ["node healthcheck.js", "IMAGE"],
    [null, "NONE"],
  ])("falls back on the image's HEALTHCHECK (%s)", async (image, source) => {
    vi.mocked(ContainerImageRepository.findFirstHealthcheck).mockResolvedValue({
      ...saved,
      healthcheckCommand: null,
    });
    vi.mocked(DockerService.imageHealthcheck).mockResolvedValue(image);

    await expect(HealthcheckService.get("VIEWER")).resolves.toMatchObject({
      command: null,
      source,
      imageHealthcheck: null,
    });
  });

  it("saves an empty command as no command", async () => {
    await HealthcheckService.update({
      command: "",
      startPeriodSeconds: 30,
      readyDelaySeconds: 5,
      readyTimeoutSeconds: null,
    });

    expect(ContainerImageRepository.updateHealthcheck).toHaveBeenCalledWith({
      healthcheckCommand: null,
      healthcheckStartPeriodSeconds: 30,
      readyDelaySeconds: 5,
      readyTimeoutSeconds: null,
    });
  });

  it("tells whether the command changed, without returning it twice", async () => {
    const settings = { startPeriodSeconds: 90, readyDelaySeconds: null, readyTimeoutSeconds: 600 };

    const same = await HealthcheckService.update({ ...settings, command: "test -f /tmp/healthy" });
    const changed = await HealthcheckService.update({ ...settings, command: "node check.js" });
    const removed = await HealthcheckService.update({ ...settings, command: "" });

    expect([same, changed, removed].map(({ commandChanged }) => commandChanged)).toEqual([
      false,
      true,
      true,
    ]);
    expect(same.healthcheck.command).toBe("test -f /tmp/healthy");
  });

  it("reports a 404 without a container image", async () => {
    vi.mocked(ContainerImageRepository.findFirstHealthcheck).mockResolvedValue(null);
    vi.mocked(ContainerImageRepository.updateHealthcheck).mockResolvedValue(null);

    await expect(HealthcheckService.get("OWNER")).rejects.toMatchObject({ status: 404 });
    await expect(
      HealthcheckService.update({
        command: null,
        startPeriodSeconds: 60,
        readyDelaySeconds: null,
        readyTimeoutSeconds: null,
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});
