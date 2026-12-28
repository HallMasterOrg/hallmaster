import { command, form, query } from "$app/server";
import {
  ClusterNetworksSchema,
  ContainerImageSchema,
  CreateBotSchema,
  EnvironmentSchema,
  HealthcheckSettingsSchema,
  ResourceLimitsSchema,
  RestartSettingsSchema,
  UpdateClustersSchema,
} from "@hallmaster/backend/schemas";
import { isHttpError, redirect } from "@sveltejs/kit";

import { api, loginRequired, unwrap } from "#lib/server/api.ts";

import { getClusters, getOutdatedClusters } from "./clusters.remote";

// Bot pages need a session and a registered bot.
const botRequired = {
  ...loginRequired,
  404: () => redirect(303, "/setup"),
};

export const createBot = form(
  CreateBotSchema.extend(ContainerImageSchema.shape),
  async ({ token, ...json }) => {
    // The bot may already exist when a previous run failed at the container image.
    await unwrap(api().bot.$post({ json: { token } }), { 409: () => undefined });
    await unwrap(api().bot["container-image"].$post({ json }));

    redirect(303, "/setup?step=runtime");
  },
);

export const getBot = query(async () => unwrap(api().bot.$get(), botRequired));

export const getBotProfile = query(async () => {
  try {
    return await unwrap(api().bot.profile.$get(), botRequired);
  } catch (error) {
    // Discord outages also return 424. Only keep the query alive for a replacement token.
    if (isHttpError(error, 424) && error.body.message === "Invalid Discord bot token") {
      return null;
    }
    throw error;
  }
});

export const getContainerImage = query(async () =>
  unwrap(api().bot["container-image"].$get(), botRequired),
);

export const getEnvironment = query(async () => unwrap(api().bot.environment.$get(), botRequired));

export const getRecommendedShards = query(
  async () => (await unwrap(api().bot["recommended-shards"].$get(), botRequired)).shards,
);

export const updateBotToken = form(CreateBotSchema, async (json) => {
  getBot().set(await unwrap(api().bot.$put({ json }), botRequired));
  await Promise.all([getOutdatedClusters().refresh(), getBotProfile().refresh()]);
});

export const updateBotImage = form(ContainerImageSchema, async (json) => {
  getContainerImage().set(await unwrap(api().bot["container-image"].$put({ json }), botRequired));
  await getOutdatedClusters().refresh();
});

export const updateEnvironment = form(EnvironmentSchema.partial(), async ({ variables = [] }) => {
  getEnvironment().set(
    await unwrap(api().bot.environment.$put({ json: { variables } }), botRequired),
  );
  await getOutdatedClusters().refresh();
});

export const updateBotLayout = command(UpdateClustersSchema, async (json) => {
  getClusters().set(await unwrap(api().clusters.$put({ json })));
  await getOutdatedClusters().refresh();
});

export const redeployClusters = command(async () => {
  getClusters().set(await unwrap(api().clusters.redeploy.$post()));
});

export const getWebhook = query(async () => unwrap(api().bot.webhook.$get(), botRequired));

export const generateWebhookToken = command(async () => {
  const { token } = await unwrap(api().bot.webhook.token.$post());
  getWebhook().set({ enabled: true });

  return token;
});

export const getResources = query(async () => unwrap(api().bot.resources.$get(), botRequired));

const limits = ResourceLimitsSchema.shape;

export const updateResources = form(
  ResourceLimitsSchema.extend({
    memoryLimitMb: limits.memoryLimitMb.unwrap().optional(),
    cpuLimit: limits.cpuLimit.unwrap().optional(),
  }),
  async ({ memoryLimitMb = null, cpuLimit = null }) => {
    const { failed, ...resources } = await unwrap(
      api().bot.resources.$put({ json: { memoryLimitMb, cpuLimit } }),
      botRequired,
    );
    getResources().set(resources);

    return failed;
  },
);

export const getNetworks = query(async () => unwrap(api().bot.networks.$get(), botRequired));

export const updateNetworks = form(ClusterNetworksSchema.partial(), async ({ networks = [] }) => {
  getNetworks().set(await unwrap(api().bot.networks.$put({ json: { networks } }), botRequired));
  await getOutdatedClusters().refresh();
});

export const setupRuntime = form(
  EnvironmentSchema.extend(ClusterNetworksSchema.shape).partial(),
  async ({ variables = [], networks = [] }) => {
    const { networks: saved } = await getNetworks();

    if (networks.length !== saved.length || networks.some((name) => !saved.includes(name))) {
      await unwrap(api().bot.networks.$put({ json: { networks } }), botRequired);
    }
    await unwrap(api().bot.environment.$put({ json: { variables } }), botRequired);

    redirect(303, "/layout");
  },
);

export const getRestartSettings = query(async () => unwrap(api().bot.restarts.$get(), botRequired));

export const updateRestartSettings = command(RestartSettingsSchema, async (json) => {
  getRestartSettings().set(await unwrap(api().bot.restarts.$put({ json }), botRequired));
});

export const getHealthcheck = query(async () => unwrap(api().bot.healthcheck.$get(), botRequired));

const healthcheck = HealthcheckSettingsSchema.shape;

export const updateHealthcheck = form(
  HealthcheckSettingsSchema.extend({
    command: healthcheck.command.unwrap(),
    readyDelaySeconds: healthcheck.readyDelaySeconds.unwrap().optional(),
    readyTimeoutSeconds: healthcheck.readyTimeoutSeconds.unwrap().optional(),
  }),
  async ({ readyDelaySeconds = null, readyTimeoutSeconds = null, ...json }) => {
    getHealthcheck().set(
      await unwrap(
        api().bot.healthcheck.$put({ json: { ...json, readyDelaySeconds, readyTimeoutSeconds } }),
        botRequired,
      ),
    );
    await getOutdatedClusters().refresh();
  },
);
