import { DockerContainersAPI } from "@hallmaster/docker.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import prisma from "#lib/database";
import socket from "#lib/docker";
import DockerService from "#services/docker.service";
import ProxyService, { PROXY_API_URL, PROXY_NETWORK } from "#services/proxy.service";

import {
  ADMIN,
  addAdmin,
  containerId,
  createBot,
  inspectContainer,
  logIn,
  register,
  removeContainerOutsideHallMaster,
  request,
  resetState,
  settled,
} from "./helpers";

const NETWORK = "hallmaster-integration-database";
const DATABASE = "hallmaster-integration-database-server";
const LABELS = { "dev.hallmaster.integration": "networks" };
const JSON_HEADERS = { "Content-Type": "application/json" };
const containers = new DockerContainersAPI(socket);

let token: string;

async function call(path: string, init: { method?: string; body?: unknown } = {}) {
  const response = await request(path, { ...init, token });
  const body = (await response.json()) as unknown;
  await settled();

  return { status: response.status, body };
}

const saveNetworks = (networks: string[]) =>
  call("/bot/networks", { method: "PUT", body: { networks } });
const saveLayout = (...shards: number[][]) =>
  call("/clusters", { method: "PUT", body: shards.map((shardIds) => ({ shardIds })) });

async function networksOf(clusterId: number) {
  return Object.keys((await inspectContainer(clusterId))?.NetworkSettings.Networks ?? {}).sort();
}

async function exec(container: string, command: string) {
  const { Id } = await socket.apiCall<{ Id: string }>("POST", `/containers/${container}/exec`, {
    headers: JSON_HEADERS,
    body: JSON.stringify({ Cmd: ["sh", "-c", command], AttachStdout: true, Tty: true }),
  });
  const output = await socket.bufferApiCall("POST", `/exec/${Id}/start`, {
    headers: JSON_HEADERS,
    body: JSON.stringify({ Detach: false, Tty: true }),
  });

  return output.toString().trim();
}

async function expectDatabaseAndInternet(clusterId: number) {
  const container = await containerId(clusterId);

  expect(await exec(container!, `wget -q -T 5 -O - http://${DATABASE}`)).toContain("nginx");
  expect(await exec(container!, "ip route")).toContain("default via");
}

async function removeDatabase() {
  await DockerService.stopContainer(DATABASE);
  await DockerService.removeContainer(DATABASE);
}

async function removeNetwork() {
  const networks = await socket.apiCall<{ Id: string; Name: string }[]>("GET", "/networks");
  for (const { Id, Name } of networks) {
    if (Name === NETWORK) await socket.apiCall("DELETE", `/networks/${Id}`);
  }
}

beforeAll(async () => {
  await resetState();
  await removeDatabase();
  await removeNetwork();
  await socket.apiCall("POST", "/networks/create", {
    headers: JSON_HEADERS,
    body: JSON.stringify({ Name: NETWORK, Driver: "bridge", Internal: true, Labels: LABELS }),
  });
  await DockerService.ensureImage({
    serverName: "docker.io",
    image: "library/nginx",
    tag: "alpine",
  });
  const { Id } = await containers.create(
    { Image: "nginx:alpine", Labels: LABELS, HostConfig: { NetworkMode: NETWORK } } as never,
    DATABASE,
  );
  await containers.start(Id);
});

afterAll(async () => {
  await resetState();
  await removeDatabase();
  await removeNetwork();
});

beforeEach(async () => {
  await resetState();
  token = await register();
  await createBot();
  await call("/bot/container-image", { method: "POST", body: { url: "nginx:alpine" } });
});

describe("cluster networks", () => {
  it("lists the networks the clusters can join", async () => {
    const { status, body } = await call("/bot/networks");

    expect(status).toBe(200);
    expect(body).toMatchObject({ networks: [] });
    const { available } = body as { available: { name: string }[] };
    expect(available).toContainEqual({ name: NETWORK, internal: true });
    expect(available.map(({ name }) => name)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^(bridge|host|none|hallmaster-proxy)$/)]),
    );
  });

  it("only lets the owner change the networks", async () => {
    await addAdmin(token, ADMIN);
    const adminToken = await logIn(ADMIN);

    const response = await request("/bot/networks", {
      method: "PUT",
      token: adminToken,
      body: { networks: [NETWORK] },
    });

    expect(response.status).toBe(403);
  });

  it("refuses a network that does not exist", async () => {
    expect(await saveNetworks(["hallmaster-integration-gone"])).toEqual({
      status: 400,
      body: {
        message:
          "The clusters cannot join hallmaster-integration-gone: no such Docker network on this host",
      },
    });
  });

  it("reaches a database on an internal network without losing the internet", async () => {
    await saveNetworks([NETWORK]);
    expect((await saveLayout([0])).status).toBe(202);

    expect(await networksOf(0)).toEqual(["bridge", NETWORK].sort());
    await expectDatabaseAndInternet(0);
  });

  it("joins the networks on top of the one of the proxy", async () => {
    await DockerService.ensureNetwork(PROXY_NETWORK, {});
    const routing = vi
      .spyOn(ProxyService, "routing")
      .mockResolvedValue({ network: PROXY_NETWORK, url: PROXY_API_URL });

    try {
      await saveNetworks([NETWORK]);
      await saveLayout([0]);

      expect(await networksOf(0)).toEqual([NETWORK, PROXY_NETWORK].sort());
      await expectDatabaseAndInternet(0);
    } finally {
      routing.mockRestore();
    }
  });

  it("marks the clusters as outdated, then joins the network on a redeploy", async () => {
    await saveLayout([0], [1]);
    expect((await call("/clusters/outdated")).body).toEqual([]);

    await saveNetworks([NETWORK]);
    expect((await call("/clusters/outdated")).body).toEqual([0, 1]);

    expect((await call("/clusters/redeploy", { method: "POST" })).status).toBe(202);
    expect(await networksOf(0)).toContain(NETWORK);
    expect(await networksOf(1)).toContain(NETWORK);
    expect((await call("/clusters/outdated")).body).toEqual([]);

    await saveNetworks([]);
    await call("/clusters/redeploy", { method: "POST" });
    expect(await networksOf(0)).toEqual(["bridge"]);
  });

  it("joins the network again when a removed container is recreated", async () => {
    await saveNetworks([NETWORK]);
    await saveLayout([0]);
    await removeContainerOutsideHallMaster(0);

    expect((await call("/clusters/0/start", { method: "POST" })).status).toBe(200);
    await expectDatabaseAndInternet(0);
  });

  it("leaves the running clusters alone when a saved network is gone", async () => {
    await saveLayout([0]);
    const before = await containerId(0);
    await prisma.containerImage.updateMany({ data: { networks: ["hallmaster-integration-gone"] } });

    const refused = {
      status: 400,
      body: {
        message:
          "The clusters cannot join hallmaster-integration-gone: no such Docker network on this host",
      },
    };
    expect(await call("/clusters/redeploy", { method: "POST" })).toEqual(refused);
    expect(await saveLayout([0], [1])).toEqual(refused);

    expect(await containerId(0)).toBe(before);
    expect((await inspectContainer(0))?.State.Status).toBe("running");
  });

  it("records the change in the activity log", async () => {
    await saveNetworks([NETWORK]);

    const { body } = await call("/activity");
    const { entries } = body as { entries: unknown[] };

    expect(entries[0]).toMatchObject({
      action: "bot.networks",
      summary: `set the extra networks of the clusters to ${NETWORK}`,
    });
  });
});
