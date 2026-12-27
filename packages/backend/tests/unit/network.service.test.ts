import { beforeEach, describe, expect, it, vi } from "vitest";

import ContainerImageRepository from "#repositories/container-image.repository";
import DockerService from "#services/docker.service";
import NetworkService from "#services/network.service";

vi.mock("#repositories/container-image.repository", () => ({
  default: { findFirstNetworks: vi.fn(), updateNetworks: vi.fn() },
}));

vi.mock("#services/docker.service", () => ({
  default: { containerNetworks: vi.fn(), joinableNetworks: vi.fn() },
}));

vi.mock("#services/proxy.service", () => ({ PROXY_NETWORK: "hallmaster-proxy", default: {} }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(DockerService.joinableNetworks).mockResolvedValue([
    { name: "hallmaster-proxy", internal: false },
    { name: "web", internal: false },
    { name: "backend", internal: true },
  ]);
  vi.mocked(DockerService.containerNetworks).mockResolvedValue([]);
  vi.mocked(ContainerImageRepository.findFirstNetworks).mockResolvedValue({ networks: ["web"] });
  vi.mocked(ContainerImageRepository.updateNetworks).mockResolvedValue({ networks: ["backend"] });
});

describe("NetworkService", () => {
  it("lists the networks by name, without the one of the proxy", async () => {
    await expect(NetworkService.get()).resolves.toEqual({
      networks: ["web"],
      available: [
        { name: "backend", internal: true },
        { name: "web", internal: false },
      ],
    });
  });

  it("answers a 404 without a container image", async () => {
    vi.mocked(ContainerImageRepository.findFirstNetworks).mockResolvedValue(null);

    await expect(NetworkService.get()).rejects.toMatchObject({ status: 404 });
  });

  it("does not ask Docker anything without extra networks", async () => {
    await NetworkService.ensureAvailable([]);

    expect(DockerService.joinableNetworks).not.toHaveBeenCalled();
  });

  it("refuses to save a network that does not exist", async () => {
    await expect(NetworkService.update({ networks: ["web", "gone"] })).rejects.toMatchObject({
      status: 400,
      message: "The clusters cannot join gone: no such Docker network on this host",
    });
    expect(ContainerImageRepository.updateNetworks).not.toHaveBeenCalled();
  });

  it("keeps the clusters out of the networks of HallMaster itself", async () => {
    vi.mocked(DockerService.containerNetworks).mockResolvedValue(["backend"]);

    expect((await NetworkService.get()).available).toEqual([{ name: "web", internal: false }]);
    await expect(NetworkService.update({ networks: ["backend"] })).rejects.toMatchObject({
      status: 400,
    });
  });

  it("saves the networks that exist", async () => {
    await NetworkService.update({ networks: ["backend"] });

    expect(ContainerImageRepository.updateNetworks).toHaveBeenCalledWith(["backend"]);
  });
});
