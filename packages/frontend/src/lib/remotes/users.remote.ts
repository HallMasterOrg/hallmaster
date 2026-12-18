import { command, form, query } from "$app/server";
import { AddUserSchema, UserIdSchema } from "@hallmaster/backend/schemas";
import { redirect } from "@sveltejs/kit";

import { api, unwrap } from "#lib/server/api.ts";

import { getUser } from "./auth.remote";

export const getUsers = query(async () =>
  unwrap(api().api.users.$get(), { 401: () => redirect(303, "/login") }),
);

export const addAdmin = form(AddUserSchema, async (json) => {
  const admin = await unwrap(api().api.users.$post({ json }));
  await getUsers().refresh();

  return admin;
});

export const removeAdmin = command(UserIdSchema, async (id) => {
  await unwrap(api().api.users[":id"].$delete({ param: { id } }));
  await getUsers().refresh();
});

export const transferOwnership = command(UserIdSchema, async (id) => {
  getUsers().set(await unwrap(api().api.users[":id"].ownership.$post({ param: { id } })));
  await getUser().refresh();
});
