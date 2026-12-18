import { command, form, query } from "$app/server";
import {
  ContainerImageSchema,
  CreateBotSchema,
  EnvironmentSchema,
  UpdateClustersSchema,
} from "@hallmaster/backend/schemas";
import { redirect } from "@sveltejs/kit";

import { api, unwrap } from "#lib/server/api.ts";

import { getClusters, getOutdatedClusters } from "./clusters.remote";

// Bot pages need a session and a registered bot.
const botRequired = {
  401: () => redirect(303, "/login"),
  404: () => redirect(303, "/setup"),
};

export const createBot = form(
  CreateBotSchema.extend(ContainerImageSchema.shape),
  async ({ token, ...json }) => {
    // The bot may already exist when a previous run failed at the container image.
    await unwrap(api().api.bot.$post({ json: { token } }), { 409: () => undefined });
    await unwrap(api().api.bot["container-image"].$post({ json }));

    redirect(303, "/clusters");
  },
);

export const getBot = query(async () => unwrap(api().api.bot.$get(), botRequired));

export const getBotProfile = query(async () => unwrap(api().api.bot.profile.$get(), botRequired));

export const getContainerImage = query(async () =>
  unwrap(api().api.bot["container-image"].$get(), botRequired),
);

export const getEnvironment = query(async () =>
  unwrap(api().api.bot.environment.$get(), botRequired),
);

export const getRecommendedShards = query(
  async () => (await unwrap(api().api.bot["recommended-shards"].$get(), botRequired)).shards,
);

export const updateBotToken = form(CreateBotSchema, async (json) => {
  getBot().set(await unwrap(api().api.bot.$put({ json }), botRequired));
  await getOutdatedClusters().refresh();
});

export const updateBotImage = form(ContainerImageSchema, async (json) => {
  // The update route types `username` as optional, the read route as possibly undefined.
  const { url, username } = await unwrap(
    api().api.bot["container-image"].$put({ json }),
    botRequired,
  );
  getContainerImage().set({ url, username });
  await getOutdatedClusters().refresh();
});

export const updateEnvironment = form(EnvironmentSchema.partial(), async ({ variables = [] }) => {
  getEnvironment().set(
    await unwrap(api().api.bot.environment.$put({ json: { variables } }), botRequired),
  );
  await getOutdatedClusters().refresh();
});

export const updateBotLayout = command(UpdateClustersSchema, async (json) => {
  getClusters().set(await unwrap(api().api.clusters.$put({ json })));
  await getOutdatedClusters().refresh();
});
