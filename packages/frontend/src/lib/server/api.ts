import { API_URL } from "$app/env/private";
import { getRequestEvent } from "$app/server";
import type { AppType } from "@hallmaster/backend/client";
import { ApiErrorSchema } from "@hallmaster/backend/schemas";
import { error, redirect } from "@sveltejs/kit";
import { EventSourceParserStream } from "eventsource-parser/stream";
import { hc, parseResponse, type ClientResponse } from "hono/client";

// Typed client for the backend, authenticated with the session cookie of the current request.
export function api() {
  const token = getRequestEvent().cookies.get("token");
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  // Resolved like `new URL(path, API_URL)`: only the origin of API_URL is kept.
  return hc<AppType>(new URL("/", API_URL).href, { headers }).api;
}

// Handlers for the statuses a call treats differently, e.g. `{ 409: () => undefined }`.
export type Overrides<F> = Partial<Record<number, () => F>>;

// For calls whose page needs a session: a 401 sends the user to the login page.
export const loginRequired = { 401: () => redirect(303, "/login") };

// For calls a page can do without: a 401 gives `value` instead of an error.
export function fallbackOn401<F>(value: F): Overrides<F> {
  return { 401: () => value };
}

/**
 * Returns the typed body of a successful response. Otherwise, unless `overrides` handles the
 * status: a 401 becomes "Unauthorized", another 4xx carries the backend's message, and anything
 * else is logged and becomes a generic 500.
 */
export async function unwrap<R extends ClientResponse<unknown>, F = never>(
  response: R | Promise<R>,
  overrides: Overrides<F> = {},
) {
  const res = await response;

  if (res.ok) {
    return parseResponse(res);
  }

  const override = overrides[res.status];
  if (override) {
    return override();
  }

  if (res.status === 401) {
    error(401, "Unauthorized");
  }

  const body = ApiErrorSchema.safeParse(
    await res
      .clone()
      .json()
      .catch(() => null),
  );
  if (res.status < 500 && body.success) {
    error(res.status, body.data.message);
  }

  console.error(res.status, await res.text());
  error(500, "An error occurred");
}

// Server-sent events of a live route: a failed response is unwrapped (and throws) like any other call.
export async function unwrapEvents(response: Promise<ClientResponse<unknown>>) {
  const res = await response;
  if (!res.ok) {
    await unwrap(res);
  }
  if (!res.body) {
    console.error(res.status, await res.text());
    return error(500, "An error occurred");
  }

  return res.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream());
}
