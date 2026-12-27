import { beforeEach, describe, expect, it, vi } from "vitest";

import { FailedDependancyException } from "#exceptions/http-exceptions";
import type { ClusterDesiredStatus } from "#prisma/client";
import AlertRepository from "#repositories/alert.repository";
import BotRepository from "#repositories/bot.repository";
import ClusterRepository from "#repositories/cluster.repository";
import StatusPageRepository from "#repositories/status-page.repository";
import type { ClusterStatus } from "#schemas/cluster.schema";
import type { DiscordPlatformStatus } from "#schemas/status-page.schema";
import ClusterService from "#services/cluster.service";
import DiscordStatusService from "#services/discord-status.service";
import DiscordService from "#services/discord.service";
import StatusPageService from "#services/status-page.service";

vi.mock("#lib/env", () => ({ default: { STATUS_PAGE_CACHE_SECONDS: 30 } }));
vi.mock("#repositories/alert.repository", () => ({ default: { findManyOutline: vi.fn() } }));
vi.mock("#repositories/bot.repository", () => ({
  default: { findFirstId: vi.fn(), findFirstIdTokenAndTotalShards: vi.fn() },
}));
vi.mock("#repositories/cluster.repository", () => ({ default: { findMany: vi.fn() } }));
vi.mock("#repositories/status-page.repository", () => ({
  default: { find: vi.fn(), upsert: vi.fn() },
}));
vi.mock("#services/cluster.service", () => ({ default: { getAllObserved: vi.fn() } }));
vi.mock("#services/discord.service", () => ({ default: { getBotProfile: vi.fn() } }));
vi.mock("#services/discord-status.service", () => ({
  default: { getPlatformStatus: vi.fn() },
}));

const NOW = new Date("2026-12-20T12:00:00Z");
const LONG_AGO = new Date("2026-01-01T00:00:00Z");
const DISCORD: DiscordPlatformStatus = {
  components: [
    { name: "Gateway", state: "OPERATIONAL" },
    { name: "API", state: "OPERATIONAL" },
  ],
  incidents: [],
};

type Kind = "STOPPED" | "CRASH_LOOP" | "OOM_KILLED" | "DEPLOY_FAILED";
type History = { shardIds: number[]; createdAt: Date; stoppedAt: Date | null };

function at(time: string) {
  return new Date(`2026-12-${time}Z`);
}

function alert(
  kind: Kind,
  startedAt: string,
  resolvedAt: string | null,
  shardIds = [2, 3],
  clusterId = 1,
) {
  return {
    clusterId,
    kind,
    shardIds,
    startedAt: at(startedAt),
    resolvedAt: resolvedAt === null ? null : at(resolvedAt),
  };
}

function history(shardIds: number[], changes: Partial<History> = {}): History {
  return { shardIds, createdAt: LONG_AGO, stoppedAt: null, ...changes };
}

function uptime(alerts: ReturnType<typeof alert>[], clusters = [history([0, 1]), history([2, 3])]) {
  return StatusPageService.uptime(alerts, clusters, 4, NOW);
}

function day(result: ReturnType<typeof uptime>, date: string) {
  return result.days.find((entry) => entry.date === `2026-12-${date}`);
}

let tokens = 0;

function givenBot(enabled = true) {
  const token = `token-${++tokens}`;
  vi.mocked(BotRepository.findFirstIdTokenAndTotalShards).mockResolvedValue({
    id: "bot",
    token,
    totalShards: 4,
  });
  vi.mocked(StatusPageRepository.find).mockResolvedValue({
    enabled,
    name: null,
    description: null,
  });
  vi.mocked(ClusterService.getAllObserved).mockResolvedValue([
    { id: 0, shardIds: [0, 1], status: "RUNNING", running: true },
    { id: 1, shardIds: [2, 3], status: "ERROR", running: false },
  ]);
  vi.mocked(ClusterRepository.findMany).mockResolvedValue([
    { id: 0, desiredStatus: "RUNNING", ...history([0, 1]) },
    { id: 1, desiredStatus: "RUNNING", ...history([2, 3]) },
  ]);
  vi.mocked(AlertRepository.findManyOutline).mockResolvedValue([
    alert("STOPPED", "20T11:00:00", null),
  ]);
  vi.mocked(DiscordService.getBotProfile).mockResolvedValue({
    name: "hallbot",
    displayName: "Hall Bot",
    discriminator: "0",
    avatarUrl: "https://cdn.discordapp.com/avatars/bot/hash.png",
    bannerUrl: null,
    accentColor: null,
  });
  vi.mocked(DiscordStatusService.getPlatformStatus).mockResolvedValue(DISCORD);
}

beforeEach(async () => {
  vi.resetAllMocks();
  vi.mocked(BotRepository.findFirstId).mockResolvedValue({ id: "bot" });
  vi.mocked(StatusPageRepository.upsert).mockResolvedValue({
    enabled: true,
    name: null,
    description: null,
  });
  await StatusPageService.updateSettings({ enabled: true });
});

describe("daily uptime", () => {
  it("gives 90 days ending today", () => {
    const { days } = uptime([]);

    expect(days).toHaveLength(90);
    expect(days.at(-1)?.date).toBe("2026-12-20");
    expect(days[0]?.date).toBe("2026-09-22");
  });

  it("is full without any alert", () => {
    const result = uptime([]);

    expect(result.uptime).toBe(1);
    expect(result.days.every(({ uptime }) => uptime === 1)).toBe(true);
  });

  it("weighs an outage by the shards it hit", () => {
    const result = uptime([alert("STOPPED", "19T00:00:00", "19T12:00:00")]);

    expect(day(result, "19")?.uptime).toBeCloseTo(0.75);
  });

  it("counts the overlapping alerts of the same shards once", () => {
    const result = uptime([
      alert("STOPPED", "19T10:00:00", "19T12:00:00"),
      alert("CRASH_LOOP", "19T11:00:00", "19T13:00:00"),
    ]);

    expect(day(result, "19")?.uptime).toBeCloseTo(1 - (2 * 3) / (4 * 24));
  });

  it("counts a still open alert until now", () => {
    const result = uptime([alert("STOPPED", "20T06:00:00", null)]);

    expect(day(result, "20")?.uptime).toBeCloseTo(0.75);
  });

  it("splits an alert over the days it spans", () => {
    const result = uptime([alert("STOPPED", "18T18:00:00", "19T06:00:00")]);

    expect(day(result, "18")?.uptime).toBeCloseTo(0.875);
    expect(day(result, "19")?.uptime).toBeCloseTo(0.875);
  });

  it("does not count the alerts that are not downtime", () => {
    const result = uptime([
      alert("OOM_KILLED", "19T10:00:00", "19T10:00:00"),
      alert("DEPLOY_FAILED", "19T10:00:00", null),
    ]);

    expect(day(result, "19")?.uptime).toBe(1);
  });

  it("keeps the outages of a former layout", () => {
    const result = uptime([alert("STOPPED", "19T00:00:00", "19T06:00:00", [0, 1, 2, 3], 7)]);

    expect(day(result, "19")?.uptime).toBeCloseTo(0.75);
  });

  it("ignores the shards the bot no longer has", () => {
    const result = uptime([alert("STOPPED", "19T00:00:00", "19T12:00:00", [6, 7], 3)]);

    expect(day(result, "19")?.uptime).toBe(1);
  });

  it("leaves out the shards stopped on purpose", () => {
    const result = uptime(
      [alert("STOPPED", "20T03:00:00", null)],
      [history([0, 1]), history([2, 3], { stoppedAt: at("20T06:00:00") })],
    );

    expect(day(result, "20")).toEqual({
      date: "2026-12-20",
      uptime: 1 - (2 * 3) / (4 * 12 - 2 * 6),
      maintenance: true,
    });
    expect(day(result, "19")).toEqual({ date: "2026-12-19", uptime: 1, maintenance: false });
  });

  it("has no uptime on a day the whole bot was stopped", () => {
    const stoppedAt = at("18T00:00:00");
    const result = uptime([], [history([0, 1], { stoppedAt }), history([2, 3], { stoppedAt })]);

    expect(day(result, "19")).toEqual({ date: "2026-12-19", uptime: null, maintenance: true });
  });

  it("has no data before the first cluster existed", () => {
    const createdAt = at("19T12:00:00");
    const result = uptime(
      [alert("STOPPED", "19T12:00:00", "19T18:00:00")],
      [history([0, 1], { createdAt }), history([2, 3], { createdAt })],
    );

    expect(day(result, "18")).toEqual({ date: "2026-12-18", uptime: null, maintenance: false });
    expect(day(result, "19")?.uptime).toBeCloseTo(0.75);
    expect(result.uptime).toBeCloseTo(0.875);
  });

  it("has no data without any cluster", () => {
    const result = uptime([], []);

    expect(result.uptime).toBeNull();
    expect(result.days.every(({ uptime }) => uptime === null)).toBe(true);
  });
});

describe("incidents", () => {
  it("merges the overlapping alerts of the same shards", () => {
    expect(
      StatusPageService.incidents([
        alert("STOPPED", "19T10:00:00", "19T12:00:00"),
        alert("CRASH_LOOP", "19T11:00:00", "19T13:00:00"),
      ]),
    ).toEqual([
      {
        id: `1:2,3-${at("19T10:00:00").getTime()}`,
        kind: "CRASH_LOOP",
        shardIds: [2, 3],
        title: "Shards 2–3 were restarting repeatedly",
        startedAt: "2026-12-19T10:00:00.000Z",
        resolvedAt: "2026-12-19T13:00:00.000Z",
      },
    ]);
  });

  it("names a stop after running out of memory by its cause", () => {
    const [incident] = StatusPageService.incidents([
      alert("OOM_KILLED", "19T10:00:00", "19T10:00:00"),
      alert("STOPPED", "19T10:00:00", "19T10:05:00"),
    ]);

    expect(incident).toMatchObject({
      kind: "OOM_KILLED",
      title: "Shards 2–3 ran out of memory",
      resolvedAt: "2026-12-19T10:05:00.000Z",
    });
  });

  it("keeps apart the alerts of other shards and of other times", () => {
    const incidents = StatusPageService.incidents([
      alert("STOPPED", "19T10:00:00", "19T12:00:00", [2, 3]),
      alert("STOPPED", "19T11:00:00", "19T12:00:00", [4, 5], 2),
      alert("STOPPED", "19T13:00:00", "19T14:00:00", [2, 3]),
    ]);

    expect(incidents.map(({ shardIds, startedAt }) => [shardIds, startedAt])).toEqual([
      [[2, 3], "2026-12-19T13:00:00.000Z"],
      [[4, 5], "2026-12-19T11:00:00.000Z"],
      [[2, 3], "2026-12-19T10:00:00.000Z"],
    ]);
  });

  it("names the shards as they were laid out at the time", () => {
    const incidents = StatusPageService.incidents([
      alert("STOPPED", "19T10:00:00", "19T11:00:00", [0, 1, 2, 3], 0),
      alert("STOPPED", "18T10:00:00", "18T11:00:00", [5], 5),
      alert("STOPPED", "17T10:00:00", "17T11:00:00", [], 9),
    ]);

    expect(incidents.map(({ title }) => title)).toEqual([
      "Shards 0–3 were offline",
      "Shard 5 was offline",
      "A cluster was offline",
    ]);
  });

  it("tells an ongoing incident apart", () => {
    const incidents = StatusPageService.incidents([
      alert("STOPPED", "20T10:00:00", null),
      alert("CRASH_LOOP", "20T10:30:00", "20T11:00:00"),
      alert("STOPPED", "20T09:00:00", null, [5], 5),
    ]);

    expect(incidents).toEqual([
      expect.objectContaining({ title: "Shards 2–3 are restarting repeatedly", resolvedAt: null }),
      expect.objectContaining({ title: "Shard 5 is offline", resolvedAt: null }),
    ]);
  });

  it("ends a failed deployment when it happens, since the clusters roll back", () => {
    expect(StatusPageService.incidents([alert("DEPLOY_FAILED", "20T10:00:00", null)])).toEqual([
      expect.objectContaining({
        title: "An update failed on shards 2–3",
        resolvedAt: "2026-12-20T10:00:00.000Z",
      }),
    ]);
  });
});

describe("cluster state", () => {
  it.each<[ClusterStatus, Kind[], string]>([
    ["RUNNING", [], "OPERATIONAL"],
    ["RUNNING", ["CRASH_LOOP"], "DEGRADED"],
    ["RUNNING", ["DEPLOY_FAILED"], "OPERATIONAL"],
    ["STARTING", [], "DEGRADED"],
    ["UPDATING", [], "DEGRADED"],
    ["ERROR", [], "OUTAGE"],
    ["STOPPED", [], "MAINTENANCE"],
  ])("is %s with the %j alerts open: %s", (status, kinds, state) => {
    const alerts = kinds.map((kind) => alert(kind, "20T10:00:00", null));

    expect(
      StatusPageService.clusterState(
        { status, desiredStatus: "RUNNING", running: status === "RUNNING" },
        alerts,
      ),
    ).toBe(state);
  });

  it.each<[ClusterDesiredStatus, boolean, Kind[], string]>([
    ["RUNNING", true, [], "OPERATIONAL"],
    ["RUNNING", true, ["CRASH_LOOP"], "DEGRADED"],
    ["RUNNING", false, [], "DEGRADED"],
    ["STOPPED", false, [], "MAINTENANCE"],
  ])(
    "follows the container while it waits for a deployment: wanted %s, running %s, %j open: %s",
    (desiredStatus, running, kinds, state) => {
      const alerts = kinds.map((kind) => alert(kind, "20T10:00:00", null));

      expect(
        StatusPageService.clusterState({ status: "WAITING", desiredStatus, running }, alerts),
      ).toBe(state);
    },
  );
});

describe("overall state", () => {
  it.each([
    [["OPERATIONAL", "OPERATIONAL"], "OPERATIONAL"],
    [["OPERATIONAL", "DEGRADED"], "DEGRADED"],
    [["OPERATIONAL", "OUTAGE"], "PARTIAL_OUTAGE"],
    [["OUTAGE", "OUTAGE"], "MAJOR_OUTAGE"],
    [["OUTAGE", "MAINTENANCE"], "MAJOR_OUTAGE"],
    [["OPERATIONAL", "MAINTENANCE"], "MAINTENANCE"],
    [["MAINTENANCE", "MAINTENANCE"], "MAINTENANCE"],
    [[], "UNKNOWN"],
  ] as const)("is %j: %s", (states, state) => {
    expect(StatusPageService.state([...states])).toBe(state);
  });
});

describe("public status", () => {
  it("is not found without a bot", async () => {
    vi.mocked(BotRepository.findFirstIdTokenAndTotalShards).mockResolvedValue(null);

    await expect(StatusPageService.getPublic(NOW.getTime())).rejects.toMatchObject({
      status: 404,
      message: "Route not found",
    });
  });

  it.each([
    ["never set up", null],
    ["turned off", { enabled: false, name: null, description: null }],
  ])("is not found when the page is %s", async (_case, settings) => {
    givenBot();
    vi.mocked(StatusPageRepository.find).mockResolvedValue(settings);

    await expect(StatusPageService.getPublic(NOW.getTime())).rejects.toMatchObject({
      status: 404,
    });
  });

  it("describes the clusters and the incidents", async () => {
    givenBot();

    const status = await StatusPageService.getPublic(NOW.getTime());

    expect(status).toMatchObject({
      name: "Hall Bot",
      description: null,
      avatarUrl: "https://cdn.discordapp.com/avatars/bot/hash.png",
      state: "PARTIAL_OUTAGE",
      totalShards: 4,
      updatedAt: NOW.toISOString(),
      clusters: [
        { id: 0, shardIds: [0, 1], state: "OPERATIONAL", since: null },
        { id: 1, shardIds: [2, 3], state: "OUTAGE", since: "2026-12-20T11:00:00.000Z" },
      ],
      incidents: [{ shardIds: [2, 3], title: "Shards 2–3 are offline", resolvedAt: null }],
      discord: DISCORD,
    });
    expect(status.days).toHaveLength(90);
    expect(status.days.at(-1)?.uptime).toBeCloseTo(1 - 2 / (4 * 12));
    expect(AlertRepository.findManyOutline).toHaveBeenCalledWith(
      "bot",
      new Date("2026-09-22T00:00:00Z"),
    );
  });

  it("tells since when a cluster is stopped on purpose", async () => {
    givenBot();
    vi.mocked(ClusterService.getAllObserved).mockResolvedValue([
      { id: 0, shardIds: [0, 1], status: "RUNNING", running: true },
      { id: 1, shardIds: [2, 3], status: "STOPPED", running: false },
    ]);
    vi.mocked(ClusterRepository.findMany).mockResolvedValue([
      { id: 0, desiredStatus: "RUNNING", ...history([0, 1]) },
      { id: 1, desiredStatus: "STOPPED", ...history([2, 3], { stoppedAt: at("20T08:00:00") }) },
    ]);
    vi.mocked(AlertRepository.findManyOutline).mockResolvedValue([]);

    expect(await StatusPageService.getPublic(NOW.getTime())).toMatchObject({
      state: "MAINTENANCE",
      clusters: [
        { id: 0, state: "OPERATIONAL", since: null },
        { id: 1, state: "MAINTENANCE", since: "2026-12-20T08:00:00.000Z" },
      ],
    });
  });

  it("leaves Discord out when discordstatus.com cannot be reached", async () => {
    givenBot();
    vi.mocked(DiscordStatusService.getPlatformStatus).mockRejectedValue(new Error("timeout"));

    expect(await StatusPageService.getPublic(NOW.getTime())).toMatchObject({
      state: "PARTIAL_OUTAGE",
      discord: null,
    });
  });

  it("only gives out what the page shows", async () => {
    givenBot();
    vi.mocked(ClusterService.getAllObserved).mockResolvedValue([
      Object.assign(
        { id: 0, shardIds: [0, 1], status: "RUNNING" as const, running: true },
        { containerId: "secret-container", image: "registry/secret-image", tag: "v1-secret" },
      ),
    ]);
    vi.mocked(AlertRepository.findManyOutline).mockResolvedValue([
      Object.assign(alert("STOPPED", "20T10:00:00", "20T10:30:00", [0, 1], 0), {
        id: "secret-alert-id",
        message: "Exited with code 137 in /srv/secret",
      }),
    ]);

    const body = JSON.stringify(await StatusPageService.getPublic(NOW.getTime()));

    for (const secret of [
      "containerId",
      "secret-container",
      "image",
      "secret-image",
      "tag",
      "message",
      "137",
      "secret-alert-id",
      "token",
    ]) {
      expect(body).not.toContain(secret);
    }
  });

  it("leaves out the alerts about the whole bot", async () => {
    givenBot();
    vi.mocked(ClusterService.getAllObserved).mockResolvedValue([
      { id: 0, shardIds: [0, 1], status: "RUNNING", running: true },
      { id: 1, shardIds: [2, 3], status: "RUNNING", running: true },
    ]);
    vi.mocked(AlertRepository.findManyOutline).mockResolvedValue([
      {
        clusterId: null,
        kind: "MORE_SHARDS_RECOMMENDED",
        shardIds: [],
        startedAt: at("20T09:00:00"),
        resolvedAt: null,
      },
      {
        clusterId: null,
        kind: "STOPPED",
        shardIds: [0, 1, 2, 3],
        startedAt: at("20T10:00:00"),
        resolvedAt: null,
      },
    ]);

    const status = await StatusPageService.getPublic(NOW.getTime());

    expect(status.incidents).toEqual([]);
    expect(status.uptime).toBe(1);
    expect(status.state).toBe("OPERATIONAL");
  });

  it("prefers the name set in the settings, then the Discord name", async () => {
    givenBot();
    vi.mocked(StatusPageRepository.find).mockResolvedValue({
      enabled: true,
      name: "My bot",
      description: "Music for your server",
    });

    expect(await StatusPageService.getPublic(NOW.getTime())).toMatchObject({
      name: "My bot",
      description: "Music for your server",
    });
  });

  it("still answers when Discord is unreachable", async () => {
    givenBot();
    vi.mocked(DiscordService.getBotProfile).mockRejectedValue(
      new FailedDependancyException({ message: "Discord API is unreachable or timed out" }),
    );

    expect(await StatusPageService.getPublic(NOW.getTime())).toMatchObject({
      name: "Status",
      avatarUrl: null,
    });
  });

  it("is computed again only after 30 seconds", async () => {
    givenBot();
    const first = await StatusPageService.getPublic(NOW.getTime());

    expect(await StatusPageService.getPublic(NOW.getTime() + 29_000)).toBe(first);
    expect(ClusterService.getAllObserved).toHaveBeenCalledTimes(1);

    const later = await StatusPageService.getPublic(NOW.getTime() + 30_000);
    expect(later.updatedAt).toBe(new Date(NOW.getTime() + 30_000).toISOString());
    expect(ClusterService.getAllObserved).toHaveBeenCalledTimes(2);
  });

  it("is computed again when the settings change", async () => {
    givenBot();
    await StatusPageService.getPublic(NOW.getTime());
    await StatusPageService.updateSettings({ enabled: false });
    vi.mocked(StatusPageRepository.find).mockResolvedValue({
      enabled: false,
      name: null,
      description: null,
    });

    await expect(StatusPageService.getPublic(NOW.getTime() + 1_000)).rejects.toMatchObject({
      status: 404,
    });
  });

  it("keeps a failure for 5 seconds only", async () => {
    givenBot();
    vi.mocked(ClusterService.getAllObserved).mockRejectedValueOnce(new Error("Docker is down"));

    await expect(StatusPageService.getPublic(NOW.getTime())).rejects.toThrow("Docker is down");
    await expect(StatusPageService.getPublic(NOW.getTime() + 4_000)).rejects.toThrow(
      "Docker is down",
    );
    expect(ClusterService.getAllObserved).toHaveBeenCalledTimes(1);

    expect(await StatusPageService.getPublic(NOW.getTime() + 6_000)).toMatchObject({
      state: "PARTIAL_OUTAGE",
    });
    expect(ClusterService.getAllObserved).toHaveBeenCalledTimes(2);
  });

  it("shows routine deployments as online", async () => {
    givenBot();
    vi.mocked(ClusterService.getAllObserved).mockResolvedValue([
      { id: 0, shardIds: [0, 1], status: "WAITING", running: true },
      { id: 1, shardIds: [2, 3], status: "WAITING", running: false },
    ]);
    vi.mocked(ClusterRepository.findMany).mockResolvedValue([
      { id: 0, desiredStatus: "RUNNING", ...history([0, 1]) },
      { id: 1, desiredStatus: "STOPPED", ...history([2, 3], { stoppedAt: at("20T08:00:00") }) },
    ]);
    vi.mocked(AlertRepository.findManyOutline).mockResolvedValue([]);

    expect(await StatusPageService.getPublic(NOW.getTime())).toMatchObject({
      state: "MAINTENANCE",
      clusters: [
        { id: 0, state: "OPERATIONAL" },
        { id: 1, state: "MAINTENANCE" },
      ],
    });
  });

  it("stays neutral while the bot has no cluster", async () => {
    givenBot();
    vi.mocked(ClusterService.getAllObserved).mockResolvedValue([]);
    vi.mocked(ClusterRepository.findMany).mockResolvedValue([]);
    vi.mocked(AlertRepository.findManyOutline).mockResolvedValue([]);

    expect(await StatusPageService.getPublic(NOW.getTime())).toMatchObject({
      state: "UNKNOWN",
      uptime: null,
      clusters: [],
    });
  });
});

describe("status page settings", () => {
  it("is off until it is set up", async () => {
    vi.mocked(StatusPageRepository.find).mockResolvedValue(null);

    expect(await StatusPageService.getSettings()).toEqual({
      enabled: false,
      name: null,
      description: null,
    });
  });

  it("stores empty texts as missing", async () => {
    await StatusPageService.updateSettings({ enabled: true, name: "", description: "" });

    expect(StatusPageRepository.upsert).toHaveBeenLastCalledWith("bot", {
      enabled: true,
      name: null,
      description: null,
    });
  });

  it("needs a bot", async () => {
    vi.mocked(BotRepository.findFirstId).mockResolvedValue(null);

    await expect(StatusPageService.getSettings()).rejects.toMatchObject({ status: 404 });
  });
});
