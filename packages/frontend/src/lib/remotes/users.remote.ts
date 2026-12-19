import { command, form, query } from "$app/server";
import { AddUserSchema, UserIdSchema } from "@hallmaster/backend/schemas";

import { api, loginRequired, unwrap } from "#lib/server/api.ts";

import { getUser } from "./auth.remote";

export const getUsers = query(async () => unwrap(api().users.$get(), loginRequired));

export const addAdmin = form(AddUserSchema, async (json) => {
  const admin = await unwrap(api().users.$post({ json }));
  await getUsers().refresh();

  return admin;
});

export const removeAdmin = command(UserIdSchema, async (id) => {
  await unwrap(api().users[":id"].$delete({ param: { id } }));
  await getUsers().refresh();
});

export const transferOwnership = command(UserIdSchema, async (id) => {
  getUsers().set(await unwrap(api().users[":id"].ownership.$post({ param: { id } })));
  await getUser().refresh();
});

export const addDiscordTeam = command(async () => {
  const added = await unwrap(api().users["discord-team"].$post());
  await getUsers().refresh();

  return added;
});
