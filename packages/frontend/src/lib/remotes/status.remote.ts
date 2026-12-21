import { form, query } from "$app/server";
import { UpdateStatusPageSchema } from "@hallmaster/backend/schemas";
import { redirect } from "@sveltejs/kit";

import { api, loginRequired, unwrap } from "#lib/server/api.ts";

export const getStatusPageSettings = query(async () =>
  unwrap(api()["status-page"].$get(), {
    ...loginRequired,
    404: () => redirect(303, "/setup"),
  }),
);

export const updateStatusPage = form(
  UpdateStatusPageSchema.partial({ enabled: true }),
  async ({ enabled = false, ...json }) => {
    getStatusPageSettings().set(
      await unwrap(api()["status-page"].$put({ json: { ...json, enabled } }), loginRequired),
    );
  },
);

export const getPublicStatus = query(async () => unwrap(api().public.status.$get()));
