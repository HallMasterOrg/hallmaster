import { query } from "$app/server";
import { ActivityQuerySchema } from "@hallmaster/backend/schemas";

import { api, loginRequired, unwrap } from "#lib/server/api.ts";

export const getActivity = query(
  ActivityQuerySchema.pick({ actor: true, group: true, cursor: true }),
  async (filters) => unwrap(api().activity.$get({ query: filters }), loginRequired),
);

export const getActivityActors = query(async () =>
  unwrap(api().activity.actors.$get(), loginRequired),
);
