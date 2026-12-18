import { query } from "$app/server";

import { api, fallbackOn401, unwrap } from "#lib/server/api.ts";

export const getAlerts = query(async () =>
  unwrap(api().alerts.$get({ query: {} }), fallbackOn401([])),
);

export const getActiveAlerts = query(async () =>
  unwrap(api().alerts.$get({ query: { active: "true" } }), fallbackOn401([])),
);
