import { API_URL } from "$app/env/private";
import { json } from "@sveltejs/kit";

const FORWARDED_HEADERS = ["Authorization", "Content-Type"];

export async function forwardWebhook(request: Request, path: `/${string}`) {
  const headers = new Headers(
    FORWARDED_HEADERS.flatMap((name) => {
      const value = request.headers.get(name);

      return value === null ? [] : [[name, value] as [string, string]];
    }),
  );

  try {
    const response = await fetch(new URL(`/api/webhooks${path}`, API_URL), {
      method: request.method,
      headers,
      body: request.method === "POST" ? await request.text() : undefined,
    });

    return json(await response.json(), { status: response.status });
  } catch (cause) {
    console.error("Could not forward a webhook call to the backend", cause);

    return json({ message: "The HallMaster backend did not answer" }, { status: 502 });
  }
}
