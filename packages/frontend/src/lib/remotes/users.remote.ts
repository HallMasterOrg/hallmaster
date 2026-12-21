import { command, form, query } from "$app/server";
import { AddUserSchema, UpdateUserRoleSchema, UserIdSchema } from "@hallmaster/backend/schemas";

import { api, loginRequired, unwrap } from "#lib/server/api.ts";

import { getUser } from "./auth.remote";

export const getUsers = query(async () => unwrap(api().users.$get(), loginRequired));

export const addMember = form(AddUserSchema, async (json) => {
  const member = await unwrap(api().users.$post({ json }));
  await getUsers().refresh();

  return member;
});

export const changeRole = command(
  UpdateUserRoleSchema.extend({ id: UserIdSchema }),
  async ({ id, role }) => {
    await unwrap(api().users[":id"].role.$put({ param: { id }, json: { role } }));
    await getUsers().refresh();
  },
);

export const removeMember = command(UserIdSchema, async (id) => {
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
