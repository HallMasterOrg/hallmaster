import { query } from "$app/server";

import { api, fallbackOn401, unwrap } from "#lib/server/api.ts";

export const getUpdate = query(async () =>
  unwrap(api().update.$get(), fallbackOn401({ current: null, available: null })),
);
