import { forwardWebhook } from "#lib/server/webhooks.ts";

import type { RequestHandler } from "./$types";

export const GET: RequestHandler = ({ request, params }) =>
  forwardWebhook(request, `/deployments/${encodeURIComponent(params.id)}`);
