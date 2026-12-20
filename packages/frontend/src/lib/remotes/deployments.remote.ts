import { command, query } from "$app/server";
import {
  DeploymentRecordSchema,
  DeploymentSettingsSchema,
  DeploymentsQuerySchema,
} from "@hallmaster/backend/schemas";
import { redirect } from "@sveltejs/kit";

import { api, loginRequired, unwrap } from "#lib/server/api.ts";

import { getClusters } from "./clusters.remote";

export const getDeployments = query(DeploymentsQuerySchema, async ({ page, limit }) =>
  unwrap(
    api().deployments.$get({ query: { page: String(page), limit: String(limit) } }),
    loginRequired,
  ),
);

export const getDeploymentSettings = query(async () =>
  unwrap(api().deployments.settings.$get(), {
    ...loginRequired,
    404: () => redirect(303, "/setup"),
  }),
);

export const updateDeploymentSettings = command(DeploymentSettingsSchema, async (json) => {
  getDeploymentSettings().set(await unwrap(api().deployments.settings.$put({ json })));
});

export const rollBack = command(DeploymentRecordSchema.shape.id, async (id) => {
  await unwrap(api().deployments[":id"].rollback.$post({ param: { id } }));
  await getClusters().refresh();
});
