import { redirect } from "@sveltejs/kit";

import { getStatus, hasSession } from "#lib/server/status.ts";

import type { LayoutServerLoad } from "./$types";

export const load: LayoutServerLoad = async () => {
  const { hasBot } = await getStatus();

  if (!hasBot) {
    redirect(303, "/setup");
  }

  if (!(await hasSession())) {
    redirect(303, "/login");
  }
};
