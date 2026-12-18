import { form, getRequestEvent, query } from "$app/server";
import { redirect } from "@sveltejs/kit";

import { api, loginRequired, unwrap } from "#lib/server/api.ts";

export const getUser = query(async () => unwrap(api().api.auth.me.$get(), loginRequired));

export const logout = form(async () => {
  getRequestEvent().cookies.delete("token", { path: "/" });
  redirect(303, "/login");
});
