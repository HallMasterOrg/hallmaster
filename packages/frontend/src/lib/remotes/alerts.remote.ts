import { query } from "$app/server";

import { api, unwrap } from "#lib/server/api.ts";

export const getAlerts = query(async () =>
  unwrap(api().api.alerts.$get({ query: {} }), { 401: () => [] }),
);

export const getActiveAlerts = query(async () =>
  unwrap(api().api.alerts.$get({ query: { active: "true" } }), { 401: () => [] }),
);
