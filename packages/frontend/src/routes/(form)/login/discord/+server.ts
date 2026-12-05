import { API_URL } from "$app/env/private";
import type { DiscordAuthorizationUrl } from "@hallmaster/backend/schemas";
import { redirect } from "@sveltejs/kit";

import { createState, loginFailed, redirectUri } from "#lib/server/discord.ts";

import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ url, cookies }) => {
  const query = new URLSearchParams({ redirectUri: redirectUri(url), state: createState(cookies) });
  const response = await fetch(new URL(`/api/auth/discord?${query}`, API_URL));

  if (!response.ok) {
    console.error(await response.text());
    loginFailed("failed");
  }

  const { url: authorizationUrl } = (await response.json()) as DiscordAuthorizationUrl;
  redirect(303, authorizationUrl, { external: [new URL(authorizationUrl).origin] });
};
