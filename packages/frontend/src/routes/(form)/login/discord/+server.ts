import { redirect } from "@sveltejs/kit";

import { api, unwrap } from "#lib/server/api.ts";
import { createState, orLoginFailed, redirectUri } from "#lib/server/discord.ts";

import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ url, cookies }) => {
  const query = { redirectUri: redirectUri(url), state: createState(cookies) };
  const { url: authorizationUrl } = await orLoginFailed(
    unwrap(api().api.auth.discord.$get({ query })),
  );

  redirect(303, authorizationUrl, { external: [new URL(authorizationUrl).origin] });
};
