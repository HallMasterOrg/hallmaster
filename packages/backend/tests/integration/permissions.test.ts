import { beforeEach, describe, expect, it } from "vitest";

import app from "../../src/app";
import {
  addAdmin,
  createBot,
  logIn,
  openEvents,
  register,
  request,
  resetState,
  VIEWER,
} from "./helpers";

type Operation = {
  security?: Record<string, string[]>[];
  parameters?: { name: string; in: string; schema: { enum?: string[] } }[];
  responses: Record<string, unknown>;
};

type OpenAPIDocument = { paths: Record<string, Record<string, Operation>> };

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const REFUSALS = ["Viewers can't make changes", "Only the owner can manage the members"];

let viewerToken: string;

async function openApiDocument() {
  const response = await app.request("/openapi.json");

  return (await response.json()) as OpenAPIDocument;
}

function routedChanges() {
  const routes = app.routes
    .filter(
      ({ method, path }) =>
        path.startsWith("/api/") && method !== "ALL" && !READ_METHODS.has(method),
    )
    .map(({ method, path }) => `${method} ${path.replace(/:(\w+)(\{[^}]*\})?/g, "{$1}")}`);

  return [...new Set(routes)];
}

async function changesBehindUserAuth() {
  const { paths } = await openApiDocument();

  return Object.entries(paths).flatMap(([path, operations]) =>
    Object.entries(operations)
      .filter(
        ([method, operation]) =>
          !READ_METHODS.has(method.toUpperCase()) &&
          operation.security?.some((scheme) => "bearerAuth" in scheme),
      )
      .map(([method, operation]) => ({
        route: `${method.toUpperCase()} ${path}`,
        method: method.toUpperCase(),
        path: path.replace(
          /\{(\w+)\}/g,
          (_, name: string) =>
            operation.parameters?.find(
              (parameter) => parameter.in === "path" && parameter.name === name,
            )?.schema.enum?.[0] ?? "1",
        ),
        operation,
      })),
  );
}

beforeEach(async () => {
  await resetState();
  const ownerToken = await register();
  await createBot();
  await addAdmin(ownerToken, VIEWER, "VIEWER");
  viewerToken = await logIn(VIEWER);
});

describe("viewer permissions", () => {
  it("documents every route that changes something", async () => {
    const documented = (await changesBehindUserAuth()).map(({ route }) => route);
    const { paths } = await openApiDocument();
    const allDocumented = Object.entries(paths).flatMap(([path, operations]) =>
      Object.keys(operations).map((method) => `${method.toUpperCase()} ${path}`),
    );

    expect(allDocumented).toEqual(expect.arrayContaining(routedChanges()));
    expect(documented).toEqual(
      expect.arrayContaining([
        "PUT /api/bot",
        "PUT /api/bot/environment",
        "POST /api/bot/webhook/token",
        "PUT /api/alerts/webhook",
        "PUT /api/clusters",
        "POST /api/clusters/redeploy",
        "POST /api/clusters/{id}/{action}",
        "PUT /api/users/{id}/role",
      ]),
    );
  });

  it("refuses every change from a viewer, before reading the request", async () => {
    const allowed: string[] = [];

    for (const { route, method, path, operation } of await changesBehindUserAuth()) {
      const response = await request(path.replace(/^\/api/, ""), { method, token: viewerToken });
      const body = (await response.json()) as { message?: string };

      if (response.status !== 403 || !REFUSALS.includes(body.message ?? "")) {
        allowed.push(`${route} answered ${response.status} ${JSON.stringify(body)}`);
      } else if (!("403" in operation.responses)) {
        allowed.push(`${route} does not document its 403`);
      }
    }

    expect(allowed).toEqual([]);
  });

  it("lets a viewer read everything", async () => {
    for (const path of ["/auth/me", "/bot", "/clusters", "/alerts", "/alerts/webhook", "/users"]) {
      expect({ path, status: (await request(path, { token: viewerToken })).status }).toEqual({
        path,
        status: 200,
      });
    }

    const stats = await openEvents("/clusters/stats/sse", viewerToken);
    await stats.read(0);
    expect(stats.status).toBe(200);
    expect(stats.contentType).toContain("text/event-stream");
  });
});
