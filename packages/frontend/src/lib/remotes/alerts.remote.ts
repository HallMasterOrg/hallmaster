import { command, form, query } from "$app/server";
import { UpdateAlertWebhookSchema } from "@hallmaster/backend/schemas";
import { redirect } from "@sveltejs/kit";

import { api, fallbackOn401, loginRequired, unwrap } from "#lib/server/api.ts";

export const getAlerts = query(async () =>
  unwrap(api().alerts.$get({ query: {} }), fallbackOn401([])),
);

export const getActiveAlerts = query(async () =>
  unwrap(api().alerts.$get({ query: { active: "true" } }), fallbackOn401([])),
);

export const getAlertWebhook = query(async () =>
  unwrap(api().alerts.webhook.$get(), {
    ...loginRequired,
    404: () => redirect(303, "/setup"),
  }),
);

export const updateAlertWebhook = form(UpdateAlertWebhookSchema, async (json) => {
  getAlertWebhook().set(await unwrap(api().alerts.webhook.$put({ json })));
});

export const removeAlertWebhook = command(async () => {
  getAlertWebhook().set(await unwrap(api().alerts.webhook.$delete()));
});

export const testAlertWebhook = command(async () => {
  getAlertWebhook().set(await unwrap(api().alerts.webhook.test.$post()));
});
