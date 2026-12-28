import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import RestartService from "#services/restart.service";

import {
  containerState,
  createBot,
  register,
  request,
  resetState,
  settled,
  stopContainerOutsideHallMaster,
} from "./helpers";

let token: string;

async function call(path: string, init: { method?: string; body?: unknown } = {}) {
  const response = await request(path, { ...init, token });
  const body = (await response.json()) as unknown;
  await settled();

  return { status: response.status, body };
}

async function stateAfterChecks(durationMs: number) {
  const deadline = Date.now() + durationMs;
  while (Date.now() < deadline && (await containerState(0)) !== "running") {
    await RestartService.check();
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return containerState(0);
}

beforeEach(async () => {
  await resetState();
  token = await register();
  await createBot();
  await call("/bot/container-image", { method: "POST", body: { url: "nginx:alpine" } });
  await call("/clusters", { method: "PUT", body: [{ shardIds: [0] }] });
});

afterAll(resetState);

describe("automatic restart", () => {
  it("starts a cluster stopped outside HallMaster again and records it", async () => {
    await stopContainerOutsideHallMaster(0);
    expect(await containerState(0)).toBe("exited");

    expect(await stateAfterChecks(15_000)).toBe("running");

    await vi.waitFor(async () => {
      const { body } = await call("/activity");
      expect((body as { entries: { summary: string }[] }).entries[0].summary).toBe(
        "restarted cluster 0 after it stopped on its own",
      );
    });
  });

  it("leaves a cluster stopped from the dashboard alone", async () => {
    await call("/clusters/0/stop", { method: "POST" });

    expect(await stateAfterChecks(7_000)).toBe("exited");
  });

  it("leaves the clusters alone once it is turned off", async () => {
    expect((await call("/bot/restarts")).body).toEqual({ autoRestart: true });
    expect(await call("/bot/restarts", { method: "PUT", body: { autoRestart: false } })).toEqual({
      status: 200,
      body: { autoRestart: false },
    });

    await stopContainerOutsideHallMaster(0);

    expect(await stateAfterChecks(7_000)).toBe("exited");
  });
});
