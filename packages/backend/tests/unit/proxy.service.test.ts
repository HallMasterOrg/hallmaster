import type { DockerContainer } from "@hallmaster/docker.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NotFoundException } from "#exceptions/http-exceptions";
import ClusterRepository from "#repositories/cluster.repository";
import ProxySettingsRepository from "#repositories/proxy-settings.repository";
import type { ProxySnapshot } from "#schemas/proxy.schema";
import DockerService from "#services/docker.service";
import ProxyService from "#services/proxy.service";

vi.mock("#lib/env", () => ({
  default: {
    PROXY_IMAGE: "ghcr.io/hallmasterorg/hallmaster-discord-proxy:latest",
    PROXY_STATS_INTERVAL_SECONDS: 5,
  },
}));

vi.mock("#repositories/proxy-settings.repository", () => ({
  default: { find: vi.fn(), upsert: vi.fn() },
}));

vi.mock("#repositories/cluster.repository", () => ({
  default: { findManyIdAndContainerId: vi.fn() },
}));

vi.mock("#services/docker.service", () => ({
  default: {
    connectNetwork: vi.fn(),
    containerLabels: vi.fn(),
    containersWithLabel: vi.fn(),
    create: vi.fn(),
    ensureImage: vi.fn(),
    ensureNetwork: vi.fn(),
    findContainerId: vi.fn(),
    imageId: vi.fn(),
    inspectContainer: vi.fn(),
    pullImage: vi.fn(),
    removeContainer: vi.fn(),
    startContainer: vi.fn(),
    stopContainer: vi.fn(),
    waitUntilReady: vi.fn(),
  },
}));

const histogram = (counts: number[]) => ({
  boundsMs: [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000],
  counts: [...counts, ...Array<number>(12 - counts.length).fill(0)],
  sumMs: 0,
});

function snapshot(overrides: Partial<ProxySnapshot> = {}): ProxySnapshot {
  return {
    version: "test",
    startedAt: "2026-12-20T18:00:00Z",
    uptimeSeconds: 60,
    globalLimit: 50,
    maxWaitMs: 5000,
    requests: 0,
    inFlight: 0,
    waiting: 0,
    statuses: {},
    upstreamErrors: 0,
    rateLimited: { user: 0, global: 0, shared: 0, local: 0 },
    rejected: 0,
    invalid: { window: 0, limit: 10000, windowSeconds: 600, level: "normal", total: 0 },
    queue: histogram([]),
    upstream: histogram([]),
    buckets: { tracked: 0, saturated: [] },
    routes: [],
    ...overrides,
  };
}

type Summary = { Id: string; State: string; Created: number; Labels: Record<string, string> };

function proxy(Id: string, revision: string, slot = "9090", State = "running"): Summary {
  return {
    Id,
    State,
    Created: 2,
    Labels: { "dev.hallmaster.proxy": revision, "dev.hallmaster.proxy.slot": slot },
  };
}

const sandbox: Summary = {
  Id: "hallmaster-proxy",
  State: "running",
  Created: 1,
  Labels: { "dev.hallmaster.proxy": "network" },
};

let containers: Summary[] = [];
let proxied = 0;
let served: ProxySnapshot = snapshot();
let startedAt: Record<string, string> = {};
const fetchMock = vi.fn<typeof fetch>();

function givenSettings(enabled: boolean, globalLimit = 50) {
  vi.mocked(ProxySettingsRepository.find).mockResolvedValue({
    id: 1,
    enabled,
    globalLimit,
    adminToken: "admin-token",
  });
}

function created(name: string) {
  return vi.mocked(DockerService.create).mock.calls.find(([, called]) => called === name)?.[0];
}

function inspected(id: string, networks: Record<string, { IPAddress: string }> = {}) {
  return {
    State: {
      Running: true,
      StartedAt: startedAt[id] ?? "2026-12-20T18:00:00Z",
      Health: { Status: "healthy" },
    },
    NetworkSettings: {
      Networks: networks,
      Ports: {
        "9090/tcp": [{ HostIp: "127.0.0.1", HostPort: "49153" }],
        "9091/tcp": [{ HostIp: "127.0.0.1", HostPort: "49154" }],
      },
    },
  } as unknown as DockerContainer;
}

async function deployedRevision() {
  givenSettings(true);
  containers = [sandbox];
  await ProxyService.reconcile();
  const revision = created("hallmaster-proxy-9090")!.Labels!["dev.hallmaster.proxy"];
  vi.mocked(DockerService.create).mockClear();
  vi.mocked(DockerService.removeContainer).mockClear();

  return revision;
}

beforeEach(() => {
  vi.resetAllMocks();
  containers = [];
  proxied = 0;
  served = snapshot();
  startedAt = {};

  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockImplementation((_url, init) =>
    Promise.resolve(
      Response.json(init?.method === "PUT" ? JSON.parse(init.body as string) : served),
    ),
  );

  vi.mocked(DockerService.containersWithLabel).mockImplementation((label) =>
    Promise.resolve(
      (label === "dev.hallmaster.proxy"
        ? containers
        : Array.from({ length: proxied }, (_, index) => ({ Id: `cluster-${index}` }))) as never,
    ),
  );
  vi.mocked(DockerService.findContainerId).mockResolvedValue(undefined);
  vi.mocked(DockerService.imageId).mockResolvedValue("sha256:image");
  vi.mocked(DockerService.create).mockImplementation((_body, name) =>
    Promise.resolve({ Id: name ?? "created", Warnings: [] }),
  );
  vi.mocked(DockerService.inspectContainer).mockImplementation((id) =>
    Promise.resolve(inspected(id)),
  );
  vi.mocked(DockerService.containerLabels).mockResolvedValue(new Map());
  vi.mocked(ClusterRepository.findManyIdAndContainerId).mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("proxy container", () => {
  it("runs nothing while the proxy is off and no cluster uses it", async () => {
    givenSettings(false);
    containers = [sandbox, proxy("old", "any")];

    await ProxyService.reconcile();

    expect(DockerService.create).not.toHaveBeenCalled();
    expect(DockerService.removeContainer).toHaveBeenCalledWith("old");
    expect(DockerService.removeContainer).toHaveBeenCalledWith("hallmaster-proxy");
  });

  it("touches no container before the proxy was ever set up", async () => {
    vi.mocked(ProxySettingsRepository.find).mockResolvedValue(null);
    containers = [proxy("other", "any")];

    await ProxyService.reconcile();

    expect(DockerService.create).not.toHaveBeenCalled();
    expect(DockerService.removeContainer).not.toHaveBeenCalled();
  });

  it("keeps the proxy while a cluster still goes through it", async () => {
    givenSettings(false);
    proxied = 1;

    await ProxyService.reconcile();

    expect(created("hallmaster-proxy-9090")).toBeDefined();
    expect(DockerService.removeContainer).not.toHaveBeenCalled();
  });

  it("gives the network address of the proxy to a container that never restarts", async () => {
    givenSettings(true);

    await ProxyService.reconcile();

    expect(DockerService.ensureNetwork).toHaveBeenCalledWith("hallmaster-proxy", expect.anything());
    expect(created("hallmaster-proxy")).toMatchObject({
      Image: "ghcr.io/hallmasterorg/hallmaster-discord-proxy:latest",
      Cmd: ["pause"],
      Healthcheck: { Test: ["NONE"] },
      HostConfig: {
        NetworkMode: "hallmaster-proxy",
        RestartPolicy: { Name: "unless-stopped" },
        PortBindings: {
          "9090/tcp": [{ HostIp: "127.0.0.1", HostPort: "" }],
          "9091/tcp": [{ HostIp: "127.0.0.1", HostPort: "" }],
        },
      },
      NetworkingConfig: {
        EndpointsConfig: { "hallmaster-proxy": { Aliases: ["hallmaster-proxy"] } },
      },
    });
    expect(DockerService.startContainer).toHaveBeenCalledWith("hallmaster-proxy");
  });

  it("starts the proxy inside the network of that container", async () => {
    givenSettings(true, 80);
    containers = [sandbox];

    await ProxyService.reconcile();

    expect(DockerService.ensureImage).toHaveBeenCalledWith({
      serverName: "ghcr.io",
      image: "hallmasterorg/hallmaster-discord-proxy",
      tag: "latest",
    });
    expect(created("hallmaster-proxy")).toBeUndefined();
    expect(created("hallmaster-proxy-9090")).toMatchObject({
      Image: "ghcr.io/hallmasterorg/hallmaster-discord-proxy:latest",
      Env: ["PROXY_ADMIN_TOKEN=admin-token", "PROXY_ADMIN_PORT=9090", "PROXY_GLOBAL_LIMIT=80"],
      HostConfig: {
        NetworkMode: "container:hallmaster-proxy",
        RestartPolicy: { Name: "unless-stopped" },
      },
    });
    expect(DockerService.waitUntilReady).toHaveBeenCalledWith(
      "hallmaster-proxy-9090",
      expect.anything(),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:49153/stats",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer admin-token" }),
      }),
    );
  });

  it("keeps the running proxy when nothing changed", async () => {
    const revision = await deployedRevision();
    containers = [sandbox, proxy("hallmaster-proxy-9090", revision)];

    await ProxyService.reconcile();

    expect(DockerService.create).not.toHaveBeenCalled();
    expect(DockerService.removeContainer).not.toHaveBeenCalled();
  });

  it("swaps an outdated proxy through the other slot once the new one is ready", async () => {
    givenSettings(true);
    containers = [sandbox, proxy("old", "outdated", "9090")];
    const order: string[] = [];
    vi.mocked(DockerService.waitUntilReady).mockImplementation((id) => {
      order.push(`ready ${id}`);
      return Promise.resolve();
    });
    vi.mocked(DockerService.stopContainer).mockImplementation((id) => {
      order.push(`stop ${id}`);
      return Promise.resolve();
    });

    await ProxyService.reconcile();

    expect(order).toEqual(["ready hallmaster-proxy-9091", "stop old"]);
    expect(DockerService.removeContainer).toHaveBeenCalledWith("old");
    expect(fetchMock).toHaveBeenCalledWith("http://127.0.0.1:49154/stats", expect.anything());
  });

  it("keeps the old proxy when the new one never gets ready", async () => {
    givenSettings(true);
    containers = [sandbox, proxy("old", "outdated")];
    vi.mocked(DockerService.waitUntilReady).mockRejectedValue(
      new Error("the container is unhealthy"),
    );

    await ProxyService.reconcile();

    expect(DockerService.removeContainer).not.toHaveBeenCalledWith("old");
    expect(DockerService.removeContainer).toHaveBeenCalledWith("hallmaster-proxy-9091");
    await expect(ProxyService.get()).resolves.toMatchObject({
      error: "the container is unhealthy",
    });
  });

  it("restarts the proxy when the container that holds its network restarted", async () => {
    const revision = await deployedRevision();
    containers = [sandbox, proxy("hallmaster-proxy-9090", revision)];
    startedAt = { "hallmaster-proxy": "2026-12-20T19:00:00Z" };

    await ProxyService.reconcile();

    expect(created("hallmaster-proxy-9091")).toBeDefined();
    expect(DockerService.removeContainer).toHaveBeenCalledWith("hallmaster-proxy-9090");
  });

  it("starts the container that holds the network again when it was stopped", async () => {
    givenSettings(true);
    containers = [{ ...sandbox, State: "exited" }];

    await ProxyService.reconcile();

    expect(created("hallmaster-proxy")).toBeUndefined();
    expect(DockerService.startContainer).toHaveBeenCalledWith("hallmaster-proxy");
  });

  it("changes the global limit of the running proxy without restarting it", async () => {
    givenSettings(true, 120);
    containers = [sandbox];
    served = snapshot({ globalLimit: 50 });

    await ProxyService.reconcile();

    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:49153/global-limit",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ globalLimit: 120 }) }),
    );
    expect(ProxyService.stats().current?.globalLimit).toBe(120);
  });

  it("joins the proxy network when HallMaster itself runs in a container", async () => {
    givenSettings(true);
    containers = [sandbox];
    vi.mocked(DockerService.findContainerId).mockResolvedValue("backend");
    vi.mocked(DockerService.inspectContainer).mockImplementation((id) =>
      Promise.resolve(inspected(id, { "hallmaster-proxy": { IPAddress: "172.20.0.3" } })),
    );
    vi.resetModules();
    const { default: FreshProxyService } = await import("#services/proxy.service");

    await FreshProxyService.reconcile();

    expect(DockerService.connectNetwork).toHaveBeenCalledWith("hallmaster-proxy", "backend");
    expect(fetchMock).toHaveBeenCalledWith("http://172.20.0.3:9090/stats", expect.anything());
  });
});

describe("proxy settings", () => {
  it("creates an admin token the first time the proxy is turned on", async () => {
    vi.mocked(ProxySettingsRepository.find).mockResolvedValue(null);

    await ProxyService.update({ enabled: true, globalLimit: 50 });

    expect(ProxySettingsRepository.upsert).toHaveBeenCalledWith(
      { enabled: true, globalLimit: 50 },
      expect.stringMatching(/^[0-9a-f]{64}$/),
    );
  });

  it("keeps the admin token when the settings change", async () => {
    givenSettings(true);

    await ProxyService.update({ enabled: false, globalLimit: 70 });

    expect(ProxySettingsRepository.upsert).toHaveBeenCalledWith(
      { enabled: false, globalLimit: 70 },
      "admin-token",
    );
  });

  it("gives the clusters the URL of the proxy only when it is on and healthy", async () => {
    containers = [sandbox, proxy("proxy", "any")];
    givenSettings(false);
    await expect(ProxyService.routing()).resolves.toBeNull();

    givenSettings(true);
    await expect(ProxyService.routing()).resolves.toEqual({
      url: "http://hallmaster-proxy:8080/api",
      network: "hallmaster-proxy",
    });
  });

  it("keeps the clusters on Discord while no proxy is healthy", async () => {
    givenSettings(true);
    await expect(ProxyService.routing()).resolves.toBeNull();

    containers = [sandbox, proxy("proxy", "any")];
    vi.mocked(DockerService.inspectContainer).mockResolvedValue({
      State: { Running: true, Health: { Status: "unhealthy" } },
    } as unknown as DockerContainer);
    await expect(ProxyService.routing()).resolves.toBeNull();

    containers = [{ ...sandbox, State: "exited" }, proxy("proxy", "any")];
    vi.mocked(DockerService.inspectContainer).mockImplementation((id) =>
      Promise.resolve(inspected(id)),
    );
    await expect(ProxyService.routing()).resolves.toBeNull();
  });

  it("turns the proxy back off when it cannot start", async () => {
    vi.mocked(ProxySettingsRepository.find)
      .mockResolvedValueOnce({ id: 1, enabled: false, globalLimit: 50, adminToken: "admin-token" })
      .mockResolvedValue({ id: 1, enabled: true, globalLimit: 50, adminToken: "admin-token" });
    vi.mocked(DockerService.imageId).mockResolvedValue(undefined);
    vi.mocked(ProxySettingsRepository.upsert).mockImplementation((data) => {
      givenSettings(data.enabled, data.globalLimit);
      return Promise.resolve(undefined as never);
    });

    await expect(ProxyService.update({ enabled: true, globalLimit: 50 })).rejects.toMatchObject({
      status: 424,
      message: expect.stringContaining("could not be found") as string,
    });
    expect(ProxySettingsRepository.upsert).toHaveBeenLastCalledWith(
      { enabled: false, globalLimit: 50 },
      "admin-token",
    );
    await expect(ProxyService.routing()).resolves.toBeNull();
  });

  it("explains why the image of the proxy could not be pulled", async () => {
    givenSettings(true);
    vi.mocked(DockerService.pullImage).mockRejectedValue(
      new NotFoundException({
        message: "Image ghcr.io/hallmasterorg/hallmaster-discord-proxy:latest not found",
      }),
    );

    await expect(ProxyService.upgrade()).rejects.toMatchObject({
      status: 424,
      message:
        "The proxy image could not be pulled: Image ghcr.io/hallmasterorg/hallmaster-discord-proxy:latest not found",
    });
  });

  it("keeps the proxy on when a change fails while it already runs", async () => {
    givenSettings(true);
    vi.mocked(DockerService.imageId).mockResolvedValue(undefined);

    await expect(ProxyService.update({ enabled: true, globalLimit: 70 })).resolves.toMatchObject({
      error: expect.stringContaining("could not be found") as string,
    });
    expect(ProxySettingsRepository.upsert).toHaveBeenCalledTimes(1);
  });

  it("counts the clusters deployed through the proxy", async () => {
    givenSettings(true);
    containers = [sandbox, proxy("proxy", "any")];
    vi.mocked(ClusterRepository.findManyIdAndContainerId).mockResolvedValue([
      { id: 0, containerId: "c0" },
      { id: 1, containerId: "c1" },
    ]);
    vi.mocked(DockerService.containerLabels).mockResolvedValue(
      new Map<string, Record<string, string>>([
        ["c0", { "dev.hallmaster.proxied": "true" }],
        ["c1", {}],
      ]),
    );

    await expect(ProxyService.get()).resolves.toMatchObject({
      enabled: true,
      state: "RUNNING",
      clusters: { total: 2, proxied: 1 },
    });
  });

  it("reports a missing proxy", async () => {
    givenSettings(false);

    await expect(ProxyService.get()).resolves.toMatchObject({ state: "MISSING", startedAt: null });
  });
});

describe("proxy stats", () => {
  it("turns two readings into rates and percentiles", () => {
    const startedAt = "2026-12-20T19:00:00Z";
    ProxyService.record(snapshot({ startedAt, requests: 100 }), 0);
    ProxyService.record(
      snapshot({
        startedAt,
        requests: 600,
        rateLimited: { user: 2, global: 1, shared: 4, local: 3 },
        statuses: { "5xx": 5 },
        queue: histogram([98, 0, 2]),
        upstream: histogram([0, 0, 0, 0, 100]),
        invalid: { window: 12, limit: 10000, windowSeconds: 600, level: "normal", total: 12 },
      }),
      5_000,
    );

    expect(ProxyService.stats().series.at(-1)).toMatchObject({
      at: new Date(5_000).toISOString(),
      requestsPerSecond: 100,
      discordRateLimited: 7,
      proxyRateLimited: 3,
      errors: 5,
      queueP50Ms: 0.5,
      queueP99Ms: 7.5,
      upstreamP50Ms: 37.5,
      invalidRequests: 12,
    });
  });

  it("starts a new baseline when the proxy restarts", () => {
    ProxyService.record(snapshot({ startedAt: "2026-12-20T20:00:00Z", requests: 900 }), 0);
    const points = ProxyService.stats().series.length;

    ProxyService.record(snapshot({ startedAt: "2026-12-20T20:05:00Z", requests: 3 }), 5_000);

    expect(ProxyService.stats().series).toHaveLength(points);
    expect(ProxyService.stats().current?.requests).toBe(3);
  });
});
