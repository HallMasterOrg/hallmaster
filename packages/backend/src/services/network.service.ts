import { hostname } from "node:os";

import { BadRequestException, NotFoundException } from "#exceptions/http-exceptions";
import ContainerImageRepository from "#repositories/container-image.repository";
import type { ClusterNetworks, ClusterNetworksView } from "#schemas/network.schema";

import DockerService from "./docker.service";
import { PROXY_NETWORK } from "./proxy.service";

export default class NetworkService {
  private static async available() {
    const [networks, ownNetworks] = await Promise.all([
      DockerService.joinableNetworks(),
      DockerService.containerNetworks(hostname()),
    ]);
    const reserved = new Set([PROXY_NETWORK, ...ownNetworks]);

    return networks
      .filter(({ name }) => !reserved.has(name))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  public static async get(): Promise<ClusterNetworksView> {
    const [saved, available] = await Promise.all([
      ContainerImageRepository.findFirstNetworks(),
      this.available(),
    ]);
    if (saved === null) throw new NotFoundException({ message: "Container image not found" });

    return { networks: saved.networks, available };
  }

  public static async ensureAvailable(networks: string[]) {
    if (networks.length === 0) return;

    const names = new Set((await this.available()).map(({ name }) => name));
    const missing = networks.filter((name) => !names.has(name));
    if (missing.length === 0) return;

    throw new BadRequestException({
      message: `The clusters cannot join ${missing.join(", ")}: no such Docker network on this host`,
    });
  }

  public static async update({ networks }: ClusterNetworks): Promise<ClusterNetworksView> {
    await this.ensureAvailable(networks);

    const saved = await ContainerImageRepository.updateNetworks(networks);
    if (saved === null) throw new NotFoundException({ message: "Container image not found" });

    return this.get();
  }
}
