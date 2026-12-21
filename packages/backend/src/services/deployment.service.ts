import { ConflictException, NotFoundException } from "#exceptions/http-exceptions";
import type { ContainerImage, Deployment as DeploymentRow, User } from "#prisma/client";
import BotRepository from "#repositories/bot.repository";
import ContainerImageRepository from "#repositories/container-image.repository";
import DeploymentRepository from "#repositories/deployment.repository";
import type {
  DeploymentRecord,
  Deployments,
  DeploymentSettings,
  DeploymentsQuery,
} from "#schemas/deployment.schema";
import type { Deployment, DeployWebhook } from "#schemas/webhook.schema";

import ActivityService from "./activity.service";
import ClusterOperationService from "./cluster-operation.service";
import ClusterService, { type RolloutOutcome } from "./cluster.service";
import DockerService from "./docker.service";

type Trigger = Pick<DeploymentRow, "source"> &
  Partial<Pick<DeploymentRow, "rolledBackToId">> & {
    user?: Pick<User, "id" | "username" | "displayName">;
  };
type SavedImage = Pick<ContainerImage, "serverName" | "image">;

const KEPT_DEPLOYMENTS = 100;
const INTERRUPTED_MESSAGE = "Interrupted by a restart";
const NOT_SET_UP_MESSAGE =
  "No container image is registered, finish the setup in the dashboard first";

export default class DeploymentService {
  private static imageReference({
    serverName,
    image,
    tag,
  }: Pick<DeploymentRow, "serverName" | "image" | "tag">) {
    return `${serverName}/${image}:${tag}`;
  }

  private static reason(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }

  private static sameImage(a: SavedImage, b: SavedImage) {
    return a.serverName === b.serverName && a.image === b.image;
  }

  private static rollbackRefusal(
    deployment: DeploymentRow,
    live: DeploymentRow | null,
    saved: SavedImage,
  ) {
    if (deployment.status !== "SUCCEEDED") {
      return "Only a successful deployment can be rolled back to";
    }

    if (deployment.id === live?.id) {
      return "The clusters already run this deployment";
    }

    if (!this.sameImage(deployment, saved)) {
      return `Only a deployment of the saved image ${saved.serverName}/${saved.image} can be rolled back to`;
    }

    if (live !== null && this.sameImage(live, deployment) && live.tag === deployment.tag) {
      return `The clusters already run the tag ${deployment.tag}, which may have been pushed again since: roll back to another tag, such as a commit hash`;
    }

    return null;
  }

  private static toRecord(
    deployment: DeploymentRow,
    live: DeploymentRow | null,
    saved: SavedImage | null,
  ): DeploymentRecord {
    const { userId, userName } = deployment;

    return {
      id: deployment.id,
      serverName: deployment.serverName,
      image: deployment.image,
      tag: deployment.tag,
      status: deployment.status,
      message: deployment.message,
      source: deployment.source,
      triggeredBy: userId === null ? null : { id: userId, name: userName ?? userId },
      rolledBackToId: deployment.rolledBackToId,
      startedAt: deployment.startedAt.toISOString(),
      finishedAt: deployment.finishedAt?.toISOString() ?? null,
      live: deployment.id === live?.id,
      rollbackable: saved !== null && this.rollbackRefusal(deployment, live, saved) === null,
    };
  }

  private static toDeployment(deployment: DeploymentRow): Deployment {
    return {
      id: deployment.id,
      image: this.imageReference(deployment),
      status: deployment.status,
      message: deployment.message,
      startedAt: deployment.startedAt.toISOString(),
      finishedAt: deployment.finishedAt?.toISOString() ?? null,
    };
  }

  private static async start({ source, rolledBackToId = null, user }: Trigger, tag?: string) {
    const { clusters, deployed, finished } = await ClusterService.redeploy(tag);
    const deployment = await DeploymentRepository.create({
      ...deployed,
      source,
      rolledBackToId,
      userId: user?.id ?? null,
      userName: user === undefined ? null : (user.displayName ?? user.username),
    });

    ClusterOperationService.track(
      finished
        .catch((error: unknown): RolloutOutcome => ({
          failure: this.reason(error),
          restored: false,
        }))
        .then((outcome) => this.finish(deployment, outcome)),
    );
    const live = await DeploymentRepository.findLastSucceeded({ botId: deployed.botId });
    await DeploymentRepository.prune(deployed.botId, KEPT_DEPLOYMENTS, live?.id);

    return { clusters, deployment };
  }

  private static async finish(deployment: DeploymentRow, outcome: RolloutOutcome) {
    await DeploymentRepository.finish(deployment.id, {
      status: outcome.failure === null ? "SUCCEEDED" : "FAILED",
      message: outcome.failure,
      finishedAt: new Date(),
    });

    if (outcome.failure !== null && !outcome.restored && deployment.source !== "AUTO_ROLLBACK") {
      await this.rollBackAutomatically(deployment).catch((error: unknown) => {
        console.error("Could not roll back automatically", error);
      });
    }
  }

  private static async rollBackAutomatically({ botId, serverName, image }: DeploymentRow) {
    const settings = await ContainerImageRepository.findFirstAutoRollback();
    if (!settings?.autoRollback) return;

    const target = await DeploymentRepository.findLastSucceeded({ botId, serverName, image });
    if (target === null) return;

    await this.start({ source: "AUTO_ROLLBACK", rolledBackToId: target.id }, target.tag);
    await ActivityService.recordBySystem({
      action: "deployments.auto-rollback",
      details: { image: this.imageReference(target) },
    });
  }

  public static async deploy({ tag }: DeployWebhook): Promise<Deployment> {
    const containerImage = await ContainerImageRepository.findFirst();
    if (containerImage === null) {
      throw new ConflictException({ message: NOT_SET_UP_MESSAGE });
    }

    await DockerService.pullImage({ ...containerImage, tag });
    const { deployment } = await this.start({ source: "CI" }, tag);

    return this.toDeployment(deployment);
  }

  public static async redeploy(user: Trigger["user"]) {
    const { clusters } = await this.start({ source: "DASHBOARD", user });

    return clusters;
  }

  public static async rollBack(
    id: DeploymentRow["id"],
    user: Trigger["user"],
  ): Promise<DeploymentRecord> {
    const target = await DeploymentRepository.findById(id);
    if (target === null) {
      throw new NotFoundException({ message: `Deployment ${id} not found` });
    }

    const saved = await ContainerImageRepository.findFirst();
    if (saved === null) {
      throw new ConflictException({ message: NOT_SET_UP_MESSAGE });
    }

    const live = await DeploymentRepository.findLastSucceeded({ botId: target.botId });
    const refusal = this.rollbackRefusal(target, live, saved);
    if (refusal !== null) {
      throw new ConflictException({ message: refusal });
    }

    const { deployment } = await this.start(
      { source: "ROLLBACK", rolledBackToId: target.id, user },
      target.tag,
    );

    return this.toRecord(deployment, live, saved);
  }

  public static async getAll({ page, limit }: DeploymentsQuery): Promise<Deployments> {
    const bot = await BotRepository.findFirstId();
    if (bot === null) return { items: [], total: 0 };

    const [deployments, total, live, saved] = await Promise.all([
      DeploymentRepository.findMany(bot.id, { skip: (page - 1) * limit, take: limit }),
      DeploymentRepository.count(bot.id),
      DeploymentRepository.findLastSucceeded({ botId: bot.id }),
      ContainerImageRepository.findFirst(),
    ]);

    return {
      items: deployments.map((deployment) => this.toRecord(deployment, live, saved)),
      total,
    };
  }

  public static async get(id: DeploymentRow["id"]): Promise<Deployment> {
    const deployment = await DeploymentRepository.findById(id);
    if (deployment === null) {
      throw new NotFoundException({ message: `Deployment ${id} not found` });
    }

    return this.toDeployment(deployment);
  }

  public static async interrupt() {
    await DeploymentRepository.failRunning(INTERRUPTED_MESSAGE, new Date());
  }

  public static async getSettings(): Promise<DeploymentSettings> {
    const settings = await ContainerImageRepository.findFirstAutoRollback();
    if (settings === null) {
      throw new NotFoundException({ message: "Container image not found" });
    }

    return settings;
  }

  public static async updateSettings({
    autoRollback,
  }: DeploymentSettings): Promise<DeploymentSettings> {
    const settings = await ContainerImageRepository.updateAutoRollback(autoRollback);
    if (settings === null) {
      throw new NotFoundException({ message: "Container image not found" });
    }

    return settings;
  }
}
