import { command, query } from "$app/server";
import { ProxySettingsSchema } from "@hallmaster/backend/schemas";

import { api, loginRequired, unwrap } from "#lib/server/api.ts";

import { getOutdatedClusters } from "./clusters.remote";

export const getProxy = query(async () => unwrap(api().proxy.$get(), loginRequired));

export const getProxyStats = query(async () => unwrap(api().proxy.stats.$get(), loginRequired));

export const updateProxy = command(ProxySettingsSchema, async (json) => {
  try {
    getProxy().set(await unwrap(api().proxy.$put({ json }), loginRequired));
  } catch (error) {
    await getProxy().refresh();
    throw error;
  }
  await Promise.all([getProxyStats().refresh(), getOutdatedClusters().refresh()]);
});

export const upgradeProxy = command(async () => {
  getProxy().set(await unwrap(api().proxy.upgrade.$post(), loginRequired));
});
