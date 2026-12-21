import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Activity } from "#prisma/client";
import ActivityRepository from "#repositories/activity.repository";
import { ACTIVITIES, type ActivityAction, type ActivityDetails } from "#schemas/activity.schema";
import ActivityService from "#services/activity.service";

vi.mock("#services/discord.service", () => ({
  default: {
    avatarUrl: vi.fn((id: string, hash: string | null) =>
      hash === null ? null : `https://cdn.discordapp.com/avatars/${id}/${hash}.png`,
    ),
  },
}));

vi.mock("#repositories/activity.repository", () => ({
  default: {
    create: vi.fn(),
    deleteManyBefore: vi.fn(),
    findActors: vi.fn(),
    findMany: vi.fn(),
  },
}));

const user = {
  id: "111111111111111111",
  username: "a1ex",
  displayName: "A1ex",
  avatar: "abc",
  role: "OWNER" as const,
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
};

function row(overrides: Partial<Activity> = {}): Activity {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    at: new Date("2026-12-20T10:00:00.000Z"),
    actorKind: "USER",
    actorId: user.id,
    actorName: "A1ex",
    actorAvatar: null,
    action: "auth.login",
    targetId: null,
    targetName: null,
    details: {},
    ...overrides,
  };
}

function summary<A extends ActivityAction>(
  action: A,
  details: Partial<ActivityDetails<A>>,
  target: { targetId?: string; targetName?: string } = {},
) {
  return ActivityService.summarize({
    action,
    details: details as Activity["details"],
    targetId: target.targetId ?? null,
    targetName: target.targetName ?? null,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("sentences", () => {
  it("names the cluster an action applied to", () => {
    expect(summary("cluster.restart", {}, { targetId: "2" })).toBe("restarted cluster 2");
    expect(summary("cluster.stop", {}, { targetId: "0" })).toBe("stopped cluster 0");
  });

  it("counts the clusters of a bulk action", () => {
    expect(summary("clusters.restart", { clusters: [0, 1, 2] })).toBe("restarted 3 clusters");
    expect(summary("clusters.start", { clusters: [4] })).toBe("started 1 cluster");
    expect(summary("clusters.stop", { clusters: [] })).toBe("stopped the clusters, none needed it");
  });

  it("names the clusters a bulk action failed on", () => {
    expect(summary("clusters.restart", { clusters: [0, 1], failed: [2] })).toBe(
      "restarted 2 clusters but could not restart cluster 2",
    );
    expect(summary("clusters.start", { clusters: [], failed: [0, 1] })).toBe(
      "could not start clusters 0, 1",
    );
    expect(summary("clusters.stop", { clusters: [3], failed: [] })).toBe("stopped 1 cluster");
  });

  it("says when HallMaster put the previous version back", () => {
    expect(
      summary("clusters.rollback", { image: "ghcr.io/hallmaster/bot:3f2c1a9", cluster: 2 }),
    ).toBe("put every cluster back on the previous version, cluster 2 could not run bot:3f2c1a9");
    expect(summary("clusters.recover", { clusters: [0, 1] })).toBe(
      "put clusters 0, 1 back on the previous version after an interrupted deploy",
    );
  });

  it("describes the new layout", () => {
    expect(summary("clusters.layout", { clusters: 2, shards: 8 })).toBe(
      "changed the layout to 2 clusters and 8 shards",
    );
  });

  it("shows the short image a CI deployed", () => {
    expect(summary("ci.deploy", { image: "ghcr.io/hallmaster/bot:3f2c1a9" })).toBe(
      "deployed bot:3f2c1a9",
    );
  });

  it("lists the environment changes", () => {
    expect(
      summary("bot.environment", { added: ["SENTRY_DSN"], changed: [], removed: ["DEBUG"] }),
    ).toBe("changed the environment: added SENTRY_DSN, removed DEBUG");
    expect(summary("bot.environment", { added: [], changed: [], removed: [] })).toBe(
      "saved the environment without changes",
    );
  });

  it("shortens long lists of names", () => {
    expect(
      summary("bot.environment", {
        added: ["A", "B", "C", "D", "E", "F", "G"],
        changed: ["H"],
        removed: [],
      }),
    ).toBe("changed the environment: added A, B, C, D, E and 2 more, changed H");
  });

  it("names the member, even once they are gone", () => {
    expect(summary("user.add", { role: "VIEWER" }, { targetId: "2", targetName: "Bob" })).toBe(
      "added Bob to the team as a viewer",
    );
    expect(summary("user.add", {}, { targetId: "2", targetName: "Bob" })).toBe(
      "added Bob to the team as an admin",
    );
    expect(
      summary("user.role", { from: "VIEWER", to: "ADMIN" }, { targetId: "2", targetName: "Bob" }),
    ).toBe("made Bob an admin instead of a viewer");
    expect(summary("user.remove", {}, { targetId: "222222222222222222" })).toBe(
      "removed 222222222222222222 from the team",
    );
    expect(summary("user.ownership", {}, { targetId: "2", targetName: "Bob" })).toBe(
      "gave the ownership to Bob",
    );
  });

  it("says who a team sync added", () => {
    expect(summary("user.team-sync", { added: ["Bob", "Eve"] })).toBe(
      "synced the Discord team: added Bob, Eve as admins",
    );
    expect(summary("user.team-sync", { added: ["Bob", "Eve", "Ann"], viewers: ["Eve"] })).toBe(
      "synced the Discord team: added Bob, Ann as admins and Eve as a viewer",
    );
    expect(summary("user.team-sync", { added: ["Eve"], viewers: ["Eve"] })).toBe(
      "synced the Discord team: added Eve as a viewer",
    );
    expect(summary("user.team-sync", { added: [] })).toBe(
      "synced the Discord team, nobody new to add",
    );
  });
});

describe("sentences of the deployments and the settings", () => {
  it("describes the rollbacks and their setting", () => {
    expect(summary("deployments.rollback", { image: "ghcr.io/hallmaster/bot:1.5" })).toBe(
      "rolled back to bot:1.5",
    );
    expect(summary("deployments.auto-rollback", { image: "ghcr.io/hallmaster/bot:1.5" })).toBe(
      "rolled back automatically to bot:1.5 after a failed deployment",
    );
    expect(summary("deployments.settings", { autoRollback: true })).toBe(
      "turned on automatic rollback",
    );
    expect(summary("deployments.settings", { autoRollback: false })).toBe(
      "turned off automatic rollback",
    );
  });

  it("describes the limits of the clusters", () => {
    expect(summary("bot.resources", { memoryLimitMb: 512, cpuLimit: 1.5, failed: [] })).toBe(
      "set the cluster limits to 512 MB of memory and 1.5 cores",
    );
    expect(summary("bot.resources", { memoryLimitMb: null, cpuLimit: 1, failed: [2] })).toBe(
      "set the cluster limits to no memory limit and 1 core but could not apply them to cluster 2",
    );
  });

  it("says the healthcheck command changed without showing it", () => {
    expect(summary("bot.healthcheck", { commandChanged: true })).toBe(
      "changed the healthcheck command",
    );
    expect(summary("bot.healthcheck", { commandChanged: false })).toBe(
      "updated the healthcheck timing",
    );
  });

  it("describes the status page and the proxy", () => {
    expect(summary("status-page.update", { enabled: true })).toBe("turned on the status page");
    expect(summary("status-page.update", { enabled: false })).toBe("turned off the status page");
    expect(summary("proxy.update", { enabled: true, globalLimit: 50 })).toBe(
      "turned on the Discord API proxy with a limit of 50 requests per second",
    );
    expect(summary("proxy.update", { enabled: false, globalLimit: 50 })).toBe(
      "turned off the Discord API proxy",
    );
    expect(summary("proxy.upgrade", { image: "ghcr.io/hallmasterorg/proxy:latest" })).toBe(
      "upgraded the Discord API proxy to proxy:latest",
    );
  });
});

describe("recording", () => {
  it("snapshots the name and avatar of the member", async () => {
    await ActivityService.record({
      actor: { kind: "USER", user },
      action: "cluster.restart",
      target: { id: 2 },
    });

    expect(ActivityRepository.create).toHaveBeenCalledWith({
      actorKind: "USER",
      actorId: user.id,
      actorName: "A1ex",
      actorAvatar: "abc",
      action: "cluster.restart",
      targetId: "2",
      targetName: null,
      details: {},
    });
  });

  it("names the CI and HallMaster", async () => {
    await ActivityService.record({
      actor: { kind: "CI" },
      action: "ci.deploy",
      details: { image: "bot:1" },
    });
    await ActivityService.record({ actor: { kind: "SYSTEM" }, action: "clusters.redeploy" });

    expect(vi.mocked(ActivityRepository.create).mock.calls.map(([data]) => data)).toMatchObject([
      { actorKind: "CI", actorName: "CI" },
      { actorKind: "SYSTEM", actorName: "HallMaster" },
    ]);
  });

  it("records what HallMaster did on its own without failing the operation", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(ActivityRepository.create)
      .mockResolvedValueOnce({} as Activity)
      .mockRejectedValueOnce(new Error("database is down"));

    await ActivityService.recordBySystem({
      action: "clusters.recover",
      details: { clusters: [0] },
    });
    await expect(
      ActivityService.recordBySystem({ action: "clusters.recover", details: { clusters: [1] } }),
    ).resolves.toBeUndefined();

    expect(ActivityRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        actorKind: "SYSTEM",
        actorName: "HallMaster",
        action: "clusters.recover",
        details: { clusters: [0] },
      }),
    );
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("keeps only the declared details, so a secret passed by mistake is dropped", async () => {
    const details = {
      image: "registry.example.com/bot:2",
      password: "registry-password",
      token: "discord-token",
    };

    await ActivityService.record({
      actor: { kind: "USER", user },
      action: "bot.image",
      details,
    });

    const stored = JSON.stringify(vi.mocked(ActivityRepository.create).mock.calls);
    expect(stored).toContain("registry.example.com/bot:2");
    expect(stored).not.toContain("registry-password");
    expect(stored).not.toContain("discord-token");
  });

  it("declares no detail that could hold a secret", () => {
    const keys = Object.values(ACTIVITIES).flatMap(({ details }) => Object.keys(details.shape));

    expect(keys.filter((key) => /token|password|secret|value|url/i.test(key))).toEqual([]);
  });
});

describe("pages", () => {
  it("asks one more entry than the limit to know if another page follows", async () => {
    vi.mocked(ActivityRepository.findMany).mockResolvedValue([
      row({ id: "00000000-0000-4000-8000-000000000003" }),
      row({ id: "00000000-0000-4000-8000-000000000002" }),
      row({ id: "00000000-0000-4000-8000-000000000001" }),
    ]);

    const page = await ActivityService.getPage({ limit: 2 });

    expect(ActivityRepository.findMany).toHaveBeenCalledWith({
      where: { actorId: undefined },
      cursor: undefined,
      limit: 3,
    });
    expect(page.entries.map(({ id }) => id)).toEqual([
      "00000000-0000-4000-8000-000000000003",
      "00000000-0000-4000-8000-000000000002",
    ]);
    expect(page.nextCursor).toBe("00000000-0000-4000-8000-000000000002");
  });

  it("filters by member, CI and group", async () => {
    vi.mocked(ActivityRepository.findMany).mockResolvedValue([]);

    await ActivityService.getPage({ limit: 10, actor: user.id, group: "deploys" });
    await ActivityService.getPage({ limit: 10, actor: "CI" });

    expect(vi.mocked(ActivityRepository.findMany).mock.calls.map(([query]) => query.where)).toEqual(
      [
        {
          actorId: user.id,
          action: {
            in: [
              "clusters.redeploy",
              "ci.deploy",
              "clusters.rollback",
              "clusters.recover",
              "deployments.rollback",
              "deployments.auto-rollback",
              "deployments.settings",
            ],
          },
        },
        { actorKind: "CI" },
      ],
    );
  });

  it("shows the entry as a sentence with its group", async () => {
    vi.mocked(ActivityRepository.findMany).mockResolvedValue([
      row({ action: "cluster.restart", targetId: "2", actorAvatar: "abc" }),
    ]);

    const { entries, nextCursor } = await ActivityService.getPage({ limit: 50 });

    expect(nextCursor).toBeNull();
    expect(entries).toEqual([
      {
        id: "00000000-0000-4000-8000-000000000001",
        at: "2026-12-20T10:00:00.000Z",
        actor: {
          kind: "USER",
          id: user.id,
          name: "A1ex",
          avatarUrl: expect.stringContaining(user.id),
        },
        action: "cluster.restart",
        group: "clusters",
        target: { id: "2", name: null },
        details: {},
        summary: "restarted cluster 2",
      },
    ]);
  });
});

describe("old entries", () => {
  it("falls back to a generic sentence when the details no longer match", async () => {
    vi.mocked(ActivityRepository.findMany).mockResolvedValue([
      row({ action: "clusters.layout", details: { count: 2 } }),
      row({ action: "ci.deploy", details: "bot:1.0" }),
    ]);

    const { entries } = await ActivityService.getPage({ limit: 50 });

    expect(entries.map(({ details, summary }) => ({ details, summary }))).toEqual([
      { details: {}, summary: "changed the clusters" },
      { details: {}, summary: "changed the deployment" },
    ]);
  });

  it("reads a bulk action recorded before the failed clusters were kept", async () => {
    vi.mocked(ActivityRepository.findMany).mockResolvedValue([
      row({ action: "clusters.restart", details: { clusters: [0, 1] } }),
    ]);

    const { entries } = await ActivityService.getPage({ limit: 50 });

    expect(entries[0]).toMatchObject({
      details: { clusters: [0, 1], failed: [] },
      summary: "restarted 2 clusters",
    });
  });

  it("skips an action that no longer exists", async () => {
    vi.mocked(ActivityRepository.findMany).mockResolvedValue([row({ action: "bot.rename" })]);

    const { entries } = await ActivityService.getPage({ limit: 50 });

    expect(entries).toEqual([]);
  });
});

describe("pruning", () => {
  it("deletes the entries older than 90 days", async () => {
    await ActivityService.prune(new Date("2026-12-20T00:00:00.000Z"));

    expect(ActivityRepository.deleteManyBefore).toHaveBeenCalledWith(
      new Date("2026-09-21T00:00:00.000Z"),
    );
  });
});
