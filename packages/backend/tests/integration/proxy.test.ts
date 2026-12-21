import { DockerContainersAPI } from "@hallmaster/docker.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import prisma from "#lib/database";
import socket from "#lib/docker";
import env from "#lib/env";
import DockerService from "#services/docker.service";
import ProxyService from "#services/proxy.service";

import {
  containerEnvironment,
  containerId,
  createBot,
  register,
  request,
  resetState,
  settled,
} from "./helpers";

type Proxy = {
  enabled: boolean;
  globalLimit: number;
  state: string;
  error: string | null;
  clusters: { total: number; proxied: number };
};

const MOCK = "hallmaster-discord-mock-integration";
const UPSTREAM = env.PROXY_UPSTREAM_URL;
const containers = new DockerContainersAPI(socket);

let token: string;

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}) {
  const response = await request(path, { ...init, token });
  const body = (await response.json()) as T;
  await settled();

  return { status: response.status, body };
}

async function proxyContainers() {
  return containers.list({ all: true, filters: { label: ["dev.hallmaster.proxy"] } });
}

async function removeProxy() {
  await prisma.proxySettings.deleteMany();
  for (const { Id } of await proxyContainers()) {
    await DockerService.stopContainer(Id);
    await DockerService.removeContainer(Id);
  }
}

async function exec(container: string, command: string) {
  const { Id } = await socket.apiCall<{ Id: string }>("POST", `/containers/${container}/exec`, {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ Cmd: ["sh", "-c", command], AttachStdout: true, Tty: true }),
  });
  const output = await socket.bufferApiCall("POST", `/exec/${Id}/start`, {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ Detach: false, Tty: true }),
  });

  return output.toString().trim();
}

async function turnOn(globalLimit = 50) {
  const { status, body } = await call<Proxy>("/proxy", {
    method: "PUT",
    body: { enabled: true, globalLimit },
  });
  expect(status).toBe(200);

  return body;
}

async function deployCluster() {
  const { status } = await call("/clusters", { method: "PUT", body: [{ shardIds: [0] }] });
  expect(status).toBe(202);

  return (await containerId(0))!;
}

beforeAll(async () => {
  await DockerService.ensureNetwork("hallmaster-proxy", { "dev.hallmaster.proxy": "network" });
  const { Id } = await DockerService.create(
    {
      Image: "hallmaster-discord-mock:integration",
      Env: ["MOCK_LATENCY_MS=5"],
      HostConfig: { NetworkMode: "hallmaster-proxy" },
    },
    MOCK,
  );
  await DockerService.startContainer(Id);
});

afterAll(async () => {
  await resetState();
  await removeProxy();
  await DockerService.stopContainer(MOCK);
  await DockerService.removeContainer(MOCK);
});

beforeEach(async () => {
  env.PROXY_UPSTREAM_URL = UPSTREAM;
  await resetState();
  await removeProxy();
  token = await register();
  await createBot();

  const { status } = await call("/bot/container-image", {
    method: "POST",
    body: { url: "nginx:alpine" },
  });
  expect(status).toBe(201);
});

describe("proxy container", () => {
  it("runs the proxy once it is turned on and removes it once it is off", async () => {
    const proxy = await turnOn(80);

    expect(proxy).toMatchObject({ enabled: true, globalLimit: 80, state: "RUNNING", error: null });
    const running = await proxyContainers();
    expect(running.map(({ Names }) => Names[0]).toSorted()).toEqual([
      "/hallmaster-proxy",
      "/hallmaster-proxy-9090",
    ]);
    expect(running.every(({ State }) => State === "running")).toBe(true);

    const { body } = await call<Proxy>("/proxy", {
      method: "PUT",
      body: { enabled: false, globalLimit: 80 },
    });

    expect(body).toMatchObject({ enabled: false, state: "MISSING" });
    expect(await proxyContainers()).toEqual([]);
  });

  it("refuses a global limit below one request per second", async () => {
    const { status } = await call("/proxy", {
      method: "PUT",
      body: { enabled: true, globalLimit: 0 },
    });

    expect(status).toBe(400);
  });
});

describe("clusters behind the proxy", () => {
  it("sends the requests of the clusters through the proxy up to Discord", async () => {
    await turnOn();
    const cluster = await deployCluster();

    expect(await containerEnvironment(0)).toContain(
      "DISCORD_API_URL=http://hallmaster-proxy:8080/api",
    );
    const answer = await exec(
      cluster,
      'wget -q -O - --header "Authorization: Bot integration.token" "$DISCORD_API_URL/v10/users/@me"',
    );
    expect(JSON.parse(answer)).toEqual({ id: "1", path: "/api/v10/users/@me" });

    await ProxyService.reconcile();
    const { body: proxy } = await call<Proxy>("/proxy");
    const { body: stats } = await call<{ current: { requests: number } }>("/proxy/stats");

    expect(proxy.clusters).toEqual({ total: 1, proxied: 1 });
    expect(stats.current.requests).toBeGreaterThanOrEqual(1);
  });

  it("marks the clusters outdated when the proxy is turned on", async () => {
    await deployCluster();
    const { body: before } = await call<number[]>("/clusters/outdated");

    await turnOn();
    const { body: after } = await call<number[]>("/clusters/outdated");

    expect(before).toEqual([]);
    expect(after).toEqual([0]);
  });

  it("keeps the proxy until no cluster goes through it anymore", async () => {
    await turnOn();
    await deployCluster();

    const { body: off } = await call<Proxy>("/proxy", {
      method: "PUT",
      body: { enabled: false, globalLimit: 50 },
    });
    expect(off).toMatchObject({ enabled: false, state: "RUNNING" });

    const { status } = await call("/clusters/redeploy", { method: "POST" });
    expect(status).toBe(202);
    await settled();
    await ProxyService.reconcile();

    expect(await containerEnvironment(0)).not.toContainEqual(
      expect.stringMatching(/^DISCORD_API_URL=/),
    );
    await expect(call<Proxy>("/proxy")).resolves.toMatchObject({ body: { state: "MISSING" } });
  });

  it("swaps the proxy without failing a single request of the clusters", async () => {
    await turnOn();
    const cluster = await deployCluster();
    const before = (await proxyContainers()).find(({ Names }) => Names[0] !== "/hallmaster-proxy");

    const load = exec(
      cluster,
      [
        "failed=0",
        "for i in $(seq 1 150); do",
        'wget -q -O /dev/null -T 10 --header "Authorization: Bot integration.token" "$DISCORD_API_URL/v10/channels/$i/messages" || failed=$((failed + 1))',
        "sleep 0.05",
        "done",
        "echo $failed",
      ].join("\n"),
    );
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    env.PROXY_UPSTREAM_URL = `${UPSTREAM}/`;
    await ProxyService.reconcile();

    expect(await load).toBe("0");
    const after = (await proxyContainers()).filter(({ Names }) => Names[0] !== "/hallmaster-proxy");
    expect(after).toHaveLength(1);
    expect(after[0].Id).not.toBe(before?.Id);
    expect(after[0].Names).toEqual(["/hallmaster-proxy-9091"]);
  });
});
