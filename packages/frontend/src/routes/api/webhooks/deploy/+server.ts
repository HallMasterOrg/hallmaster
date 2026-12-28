import { forwardWebhook } from "#lib/server/webhooks.ts";

import type { RequestHandler } from "./$types";

export const POST: RequestHandler = ({ request }) => forwardWebhook(request, "/deploy");
