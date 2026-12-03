import { redirect } from "@sveltejs/kit";
import type { HandleClientError } from "@sveltejs/kit/hooks";

export const handleError: HandleClientError = async ({ kind, error }) => {
  if (kind === "app") {
    switch (error.status) {
      case 404:
        return redirect(303, "/clusters");

      default:
        break;
    }
  }
};
