import { getRequestEvent } from "$app/server";

import { api, unwrap } from "#lib/server/api.ts";

export async function getStatus() {
  return unwrap(api().api.status.$get());
}

// The backend refuses an expired or forged token with a 401 on any protected route.
export async function hasSession() {
  if (getRequestEvent().cookies.get("token") === undefined) {
    return false;
  }

  const response = await api().api.bot.$get();

  return response.status !== 401;
}
