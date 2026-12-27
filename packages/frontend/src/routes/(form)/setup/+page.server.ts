import { redirect } from "@sveltejs/kit";

import { api, loginRequired, unwrap } from "#lib/server/api.ts";
import { getStatus, hasSession } from "#lib/server/status.ts";

import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ url }) => {
  const { hasUser, hasBot } = await getStatus();

  if (!hasUser) {
    return { step: "account" as const };
  }

  if (hasBot) {
    if (url.searchParams.get("step") !== "runtime") {
      redirect(303, "/clusters");
    }

    const { role } = await unwrap(api().auth.me.$get(), loginRequired);
    if (role !== "OWNER") {
      redirect(303, "/clusters");
    }

    return { step: "runtime" as const };
  }

  // Registering the bot needs the session of the account created at the first step
  if (!(await hasSession())) {
    redirect(303, "/login");
  }

  return { step: "bot" as const };
};
