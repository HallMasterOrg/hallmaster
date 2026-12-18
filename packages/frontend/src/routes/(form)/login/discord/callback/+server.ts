import { redirect } from "@sveltejs/kit";

import { api, unwrap } from "#lib/server/api.ts";
import { consumeState, loginFailed, orLoginFailed, redirectUri } from "#lib/server/discord.ts";
import { getStatus } from "#lib/server/status.ts";

import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ url, cookies }) => {
  const state = consumeState(cookies);
  const code = url.searchParams.get("code");

  if (code === null) {
    redirect(303, "/login");
  }

  if (state === undefined || url.searchParams.get("state") !== state) {
    loginFailed("failed");
  }

  const { token } = await orLoginFailed(
    unwrap(api().api.auth.discord.$post({ json: { code, redirectUri: redirectUri(url) } }), {
      403: () => loginFailed("forbidden"),
    }),
  );
  cookies.set("token", token, { path: "/" });

  const { hasBot } = await getStatus();
  redirect(303, hasBot ? "/clusters" : "/setup");
};
