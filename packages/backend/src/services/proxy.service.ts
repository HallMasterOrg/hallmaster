import { createHash, randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

import type { DockerContainerSummary } from "@hallmaster/docker.js";

import { FailedDependancyException } from "#exceptions/http-exceptions";
import env from "#lib/env";
import ClusterRepository from "#repositories/cluster.repository";
import ProxySettingsRepository from "#repositories/proxy-settings.repository";
import {
  ProxySnapshotSchema,
  type Proxy,
  type ProxySettings,
  type ProxySnapshot,
  type ProxyState,
  type ProxyStats,
  type ProxyStatsPoint,
} from "#schemas/proxy.schema";

import DockerService, { type ContainerCreation, type RegistryImage } from "./docker.service";

type Histogram = ProxySnapshot["queue"];
type Reading = { at: number; snapshot: ProxySnapshot };
type Settings = ProxySettings & { adminToken: string };

export type ProxyRouting = { url: string; network: string };

export const PROXY_NETWORK = "hallmaster-proxy";
const PROXY_LABEL = "dev.hallmaster.proxy";
const SLOT_LABEL = "dev.hallmaster.proxy.slot";
const SANDBOX = "network";
const API_PORT = 8080;
const SLOTS = ["9090", "9091"] as const;
const STOP_TIMEOUT_SECONDS = 15;
const REQUEST_TIMEOUT_MS = 3_000;
const READINESS = { delayMs: 0, timeoutMs: 60_000 };
const HISTORY_SECONDS = 3_600;
const DEFAULT_SETTINGS: ProxySettings = { enabled: false, globalLimit: 50 };

export const PROXIED_LABEL = "dev.hallmaster.proxied";
export const PROXY_VARIABLE = "DISCORD_API_URL";
export const PROXY_API_URL = `http://${PROXY_NETWORK}:${API_PORT}/api`;

export default class ProxyService {
  private static controller = new AbortController();
  private static queue: Promise<unknown> = Promise.resolve();
  private static self: Promise<string | undefined> | undefined;
  private static error: string | null = null;
  private static previous: Reading | null = null;
  private static latest: ProxySnapshot | null = null;
  private static series: ProxyStatsPoint[] = [];

  private static exclusive<T>(task: () => Promise<T>) {
    const run = this.queue.then(task);
    this.queue = run.catch(() => undefined);

    return run;
  }

  private static reason(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }

  private static registryImage(reference: string): RegistryImage {
    const slash = reference.lastIndexOf("/");
    const colon = reference.lastIndexOf(":");
    const [name, tag] =
      colon > slash
        ? [reference.slice(0, colon), reference.slice(colon + 1)]
        : [reference, "latest"];
    const [first, ...rest] = name.split("/");

    if (rest.length > 0 && (first.includes(".") || first.includes(":") || first === "localhost")) {
      return { serverName: first, image: rest.join("/"), tag };
    }

    return { serverName: "docker.io", image: rest.length > 0 ? name : `library/${name}`, tag };
  }

  private static async settings() {
    const settings = await ProxySettingsRepository.find();

    return settings ?? { ...DEFAULT_SETTINGS, adminToken: null };
  }

  private static async containers() {
    const containers = await DockerService.containersWithLabel(PROXY_LABEL);
    const sorted = containers.toSorted((a, b) => b.Created - a.Created);

    return {
      sandbox: sorted.find(({ Labels }) => Labels[PROXY_LABEL] === SANDBOX),
      proxies: sorted.filter(({ Labels }) => Labels[PROXY_LABEL] !== SANDBOX),
    };
  }

  private static running(containers: DockerContainerSummary[]) {
    return containers.filter(({ State }) => State === "running");
  }

  private static async proxiedContainers() {
    const containers = await DockerService.containersWithLabel(PROXIED_LABEL);

    return containers.length;
  }

  private static async ownContainer() {
    this.self ??= DockerService.findContainerId(hostname()).catch(() => undefined);

    return this.self;
  }

  private static async remove(containerId: string) {
    await DockerService.stopContainer(containerId);
    await DockerService.removeContainer(containerId);
  }

  private static async removeAll(containers: DockerContainerSummary[]) {
    await Promise.all(containers.map(({ Id }) => this.remove(Id)));
  }

  private static async ensureImage() {
    const image = this.registryImage(env.PROXY_IMAGE);
    await DockerService.ensureImage(image);

    const imageId = await DockerService.imageId(image);
    if (imageId === undefined) throw new Error(`Image ${env.PROXY_IMAGE} could not be found`);

    return imageId;
  }

  private static revision(imageId: string, adminToken: string) {
    return createHash("sha256")
      .update(JSON.stringify([imageId, env.PROXY_UPSTREAM_URL ?? null, adminToken]))
      .digest("hex");
  }

  private static async ensureSandbox(sandbox: DockerContainerSummary | undefined) {
    if (sandbox?.State === "running") return sandbox.Id;

    const id =
      sandbox?.Id ??
      (
        await DockerService.create(
          {
            Image: env.PROXY_IMAGE,
            Cmd: ["pause"],
            Labels: { [PROXY_LABEL]: SANDBOX },
            ExposedPorts: Object.fromEntries(SLOTS.map((slot) => [`${slot}/tcp`, {}])),
            Healthcheck: { Test: ["NONE"] },
            HostConfig: {
              NetworkMode: PROXY_NETWORK,
              RestartPolicy: { Name: "unless-stopped" },
              PortBindings: Object.fromEntries(
                SLOTS.map((slot) => [`${slot}/tcp`, [{ HostIp: "127.0.0.1", HostPort: "" }]]),
              ),
            },
            NetworkingConfig: {
              EndpointsConfig: { [PROXY_NETWORK]: { Aliases: [PROXY_NETWORK] } },
            },
          },
          PROXY_NETWORK,
        )
      ).Id;
    await DockerService.startContainer(id);

    return id;
  }

  private static creation(
    sandboxId: string,
    slot: string,
    revision: string,
    { globalLimit, adminToken }: Settings,
  ) {
    return {
      Image: env.PROXY_IMAGE,
      Env: [
        `PROXY_ADMIN_TOKEN=${adminToken}`,
        `PROXY_ADMIN_PORT=${slot}`,
        `PROXY_GLOBAL_LIMIT=${globalLimit}`,
        ...(env.PROXY_UPSTREAM_URL === undefined
          ? []
          : [`PROXY_UPSTREAM_URL=${env.PROXY_UPSTREAM_URL}`]),
      ],
      Labels: { [PROXY_LABEL]: revision, [SLOT_LABEL]: slot },
      StopTimeout: STOP_TIMEOUT_SECONDS,
      HostConfig: {
        NetworkMode: `container:${sandboxId}`,
        RestartPolicy: { Name: "unless-stopped" },
      },
    } satisfies ContainerCreation;
  }

  private static async deploy(
    sandboxId: string,
    slot: string,
    revision: string,
    settings: Settings,
  ) {
    const { Id } = await DockerService.create(
      this.creation(sandboxId, slot, revision, settings),
      `${PROXY_NETWORK}-${slot}`,
    );

    try {
      await DockerService.startContainer(Id);
      await DockerService.waitUntilReady(Id, READINESS);
    } catch (error) {
      await this.remove(Id);
      throw error;
    }

    return Id;
  }

  private static async startedAt(containerId: string) {
    const container = await DockerService.inspectContainer(containerId);

    return container === undefined ? 0 : Date.parse(container.State.StartedAt);
  }

  private static async connectSelf() {
    const self = await this.ownContainer();
    if (self !== undefined) await DockerService.connectNetwork(PROXY_NETWORK, self);
  }

  private static async adminUrl(sandboxId: string, slot: string) {
    const sandbox = await DockerService.inspectContainer(sandboxId);
    if (sandbox === undefined) return undefined;

    if ((await this.ownContainer()) !== undefined) {
      const address = sandbox.NetworkSettings.Networks[PROXY_NETWORK]?.IPAddress;

      return address ? `http://${address}:${slot}` : undefined;
    }

    const port = sandbox.NetworkSettings.Ports[`${slot}/tcp`]?.find(({ HostPort }) => HostPort);

    return port ? `http://127.0.0.1:${port.HostPort}` : undefined;
  }

  private static async admin(
    sandboxId: string,
    slot: string,
    adminToken: string,
    path: string,
    init?: RequestInit,
  ) {
    const url = await this.adminUrl(sandboxId, slot);
    if (url === undefined) throw new Error("The admin port of the proxy is not reachable");

    const response = await fetch(`${url}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`The proxy answered ${response.status} to ${path}`);

    return response.json() as Promise<unknown>;
  }

  private static quantile({ boundsMs, counts }: Histogram, q: number) {
    const total = counts.reduce((sum, count) => sum + count, 0);
    if (total === 0) return null;

    const rank = q * total;
    let seen = 0;
    for (const [index, count] of counts.entries()) {
      if (count > 0 && seen + count >= rank) {
        const lower = index === 0 ? 0 : boundsMs[index - 1];
        const upper = boundsMs[index] ?? boundsMs.at(-1)!;

        return Math.round((lower + ((upper - lower) * (rank - seen)) / count) * 10) / 10;
      }
      seen += count;
    }

    return boundsMs.at(-1)!;
  }

  private static difference(current: Histogram, previous: Histogram): Histogram {
    return {
      ...current,
      counts: current.counts.map((count, index) => count - (previous.counts[index] ?? 0)),
      sumMs: current.sumMs - previous.sumMs,
    };
  }

  private static discordRateLimited({ rateLimited }: ProxySnapshot) {
    return rateLimited.user + rateLimited.global + rateLimited.shared;
  }

  private static point(previous: Reading, current: Reading): ProxyStatsPoint {
    const [before, after] = [previous.snapshot, current.snapshot];
    const seconds = Math.max((current.at - previous.at) / 1_000, 1e-3);
    const queue = this.difference(after.queue, before.queue);
    const upstream = this.difference(after.upstream, before.upstream);

    return {
      at: new Date(current.at).toISOString(),
      requestsPerSecond: Math.round(((after.requests - before.requests) / seconds) * 100) / 100,
      discordRateLimited: this.discordRateLimited(after) - this.discordRateLimited(before),
      proxyRateLimited: after.rateLimited.local - before.rateLimited.local,
      rejected: after.rejected - before.rejected,
      errors: (after.statuses["5xx"] ?? 0) - (before.statuses["5xx"] ?? 0),
      queueP50Ms: this.quantile(queue, 0.5),
      queueP99Ms: this.quantile(queue, 0.99),
      upstreamP50Ms: this.quantile(upstream, 0.5),
      upstreamP99Ms: this.quantile(upstream, 0.99),
      invalidRequests: after.invalid.window,
      waiting: after.waiting,
    };
  }

  public static record(snapshot: ProxySnapshot, at = Date.now()) {
    const current = { at, snapshot };
    const previous = this.previous;
    this.previous = current;
    this.latest = snapshot;

    if (
      previous === null ||
      previous.snapshot.startedAt !== snapshot.startedAt ||
      snapshot.requests < previous.snapshot.requests
    ) {
      return;
    }

    const capacity = Math.ceil(HISTORY_SECONDS / env.PROXY_STATS_INTERVAL_SECONDS);
    this.series = [...this.series, this.point(previous, current)].slice(-capacity);
  }

  private static forget() {
    this.previous = null;
    this.latest = null;
  }

  private static async poll(sandboxId: string, slot: string, settings: Settings) {
    const { adminToken, globalLimit } = settings;
    const snapshot = ProxySnapshotSchema.parse(
      await this.admin(sandboxId, slot, adminToken, "/stats"),
    );

    if (snapshot.globalLimit !== globalLimit) {
      await this.admin(sandboxId, slot, adminToken, "/global-limit", {
        method: "PUT",
        body: JSON.stringify({ globalLimit }),
      });
      snapshot.globalLimit = globalLimit;
    }

    this.record(snapshot);
  }

  private static async current(proxies: DockerContainerSummary[], revision: string, since: number) {
    for (const proxy of this.running(proxies)) {
      if (proxy.Labels[PROXY_LABEL] === revision && (await this.startedAt(proxy.Id)) >= since) {
        return proxy;
      }
    }

    return undefined;
  }

  private static async converge() {
    const [settings, { sandbox, proxies }, proxied] = await Promise.all([
      this.settings(),
      this.containers(),
      this.proxiedContainers(),
    ]);
    const { adminToken } = settings;
    if (adminToken === null) return;

    if (!settings.enabled && proxied === 0) {
      await this.removeAll(proxies);
      if (sandbox !== undefined) await this.remove(sandbox.Id);
      this.forget();
      return;
    }

    await DockerService.ensureNetwork(PROXY_NETWORK, { [PROXY_LABEL]: SANDBOX });
    await this.connectSelf();

    const revision = this.revision(await this.ensureImage(), adminToken);
    const sandboxId = await this.ensureSandbox(sandbox);
    const current = await this.current(proxies, revision, await this.startedAt(sandboxId));

    let slot = current?.Labels[SLOT_LABEL];
    let proxyId = current?.Id;
    if (slot === undefined || proxyId === undefined) {
      const busy = new Set(this.running(proxies).map(({ Labels }) => Labels[SLOT_LABEL]));
      slot = SLOTS.find((candidate) => !busy.has(candidate)) ?? SLOTS[0];
      proxyId = await this.deploy(sandboxId, slot, revision, { ...settings, adminToken });
    }

    await this.removeAll(proxies.filter(({ Id }) => Id !== proxyId));
    await this.poll(sandboxId, slot, { ...settings, adminToken });
  }

  public static async reconcile() {
    return this.exclusive(async () => {
      try {
        await this.converge();
        this.error = null;
      } catch (error) {
        this.error = this.reason(error);
        this.forget();
      }

      return this.error;
    });
  }

  public static start(intervalSeconds = env.PROXY_STATS_INTERVAL_SECONDS) {
    this.stop();
    const { signal } = this.controller;

    void (async () => {
      while (!signal.aborted) {
        await this.reconcile();
        await sleep(intervalSeconds * 1_000, undefined, { signal }).catch(() => undefined);
      }
    })();
  }

  public static stop() {
    this.controller.abort();
    this.controller = new AbortController();
  }

  private static async healthy(proxies: DockerContainerSummary[]) {
    const health = await Promise.all(
      this.running(proxies).map(
        async ({ Id }) => (await DockerService.inspectContainer(Id))?.State.Health?.Status,
      ),
    );

    return health.includes("healthy");
  }

  public static async routing(): Promise<ProxyRouting | null> {
    const [{ enabled }, { sandbox, proxies }] = await Promise.all([
      this.settings(),
      this.containers(),
    ]);
    if (!enabled || sandbox?.State !== "running" || !(await this.healthy(proxies))) return null;

    return { url: PROXY_API_URL, network: PROXY_NETWORK };
  }

  private static state(container: DockerContainerSummary | undefined, health?: string): ProxyState {
    if (container === undefined) return "MISSING";
    if (container.State !== "running")
      return container.State === "restarting" ? "STARTING" : "STOPPED";
    if (health === "unhealthy") return "UNHEALTHY";

    return health === "starting" ? "STARTING" : "RUNNING";
  }

  public static async get(): Promise<Proxy> {
    const [{ enabled, globalLimit }, { sandbox, proxies }, clusters] = await Promise.all([
      this.settings(),
      this.containers(),
      ClusterRepository.findManyIdAndContainerId(),
    ]);
    const container =
      sandbox?.State === "running" ? (this.running(proxies).at(0) ?? proxies.at(0)) : sandbox;
    const [inspected, labels] = await Promise.all([
      container === undefined ? undefined : DockerService.inspectContainer(container.Id),
      DockerService.containerLabels(clusters.map(({ containerId }) => containerId)),
    ]);

    return {
      enabled,
      globalLimit,
      state: this.state(container, inspected?.State.Health?.Status),
      image: env.PROXY_IMAGE,
      startedAt:
        inspected?.State.Running === true
          ? new Date(inspected.State.StartedAt).toISOString()
          : null,
      apiUrl: PROXY_API_URL,
      variable: PROXY_VARIABLE,
      error: this.error,
      clusters: {
        total: clusters.length,
        proxied: clusters.filter(
          ({ containerId }) => labels.get(containerId)?.[PROXIED_LABEL] === "true",
        ).length,
      },
    };
  }

  public static async update(settings: ProxySettings) {
    const existing = await ProxySettingsRepository.find();
    const adminToken = existing?.adminToken ?? randomBytes(32).toString("hex");
    await ProxySettingsRepository.upsert(settings, adminToken);

    const error = await this.reconcile();
    if (error !== null && settings.enabled && existing?.enabled !== true) {
      await ProxySettingsRepository.upsert({ ...settings, enabled: false }, adminToken);
      await this.reconcile();
      throw new FailedDependancyException({ message: `The proxy could not start: ${error}` });
    }

    return this.get();
  }

  public static async upgrade() {
    await DockerService.pullImage(this.registryImage(env.PROXY_IMAGE)).catch((error: unknown) => {
      throw new FailedDependancyException({
        message: `The proxy image could not be pulled: ${this.reason(error)}`,
        cause: error,
      });
    });
    await this.reconcile();

    return this.get();
  }

  public static stats(): ProxyStats {
    const snapshot = this.latest;

    return {
      current:
        snapshot === null
          ? null
          : {
              version: snapshot.version,
              uptimeSeconds: snapshot.uptimeSeconds,
              globalLimit: snapshot.globalLimit,
              maxWaitMs: snapshot.maxWaitMs,
              requests: snapshot.requests,
              inFlight: snapshot.inFlight,
              waiting: snapshot.waiting,
              statuses: snapshot.statuses,
              upstreamErrors: snapshot.upstreamErrors,
              rateLimited: snapshot.rateLimited,
              rejected: snapshot.rejected,
              invalid: snapshot.invalid,
              queueP50Ms: this.quantile(snapshot.queue, 0.5),
              queueP99Ms: this.quantile(snapshot.queue, 0.99),
              upstreamP50Ms: this.quantile(snapshot.upstream, 0.5),
              upstreamP99Ms: this.quantile(snapshot.upstream, 0.99),
              buckets: snapshot.buckets,
              routes: snapshot.routes,
            },
      intervalSeconds: env.PROXY_STATS_INTERVAL_SECONDS,
      series: this.series,
    };
  }
}
