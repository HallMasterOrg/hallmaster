import { beforeEach, describe, expect, it } from "vitest";

import prisma from "#lib/database";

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

const REFUSALS = ["Viewers can't make changes", "Only the owner can do this"];

const PUBLIC_PREFIXES = ["/api/auth/", "/api/webhooks/"];

const VIEWER_READS = [
  "GET /api/activity",
  "GET /api/activity/actors",
  "GET /api/alerts",
  "GET /api/alerts/webhook",
  "GET /api/alerts/{id}/logs",
  "GET /api/auth/me",
  "GET /api/bot",
  "GET /api/bot/container-image",
  "GET /api/bot/environment",
  "GET /api/bot/healthcheck",
  "GET /api/bot/networks",
  "GET /api/bot/profile",
  "GET /api/bot/recommended-shards",
  "GET /api/bot/resources",
  "GET /api/bot/restarts",
  "GET /api/bot/webhook",
  "GET /api/clusters",
  "GET /api/clusters/outdated",
  "GET /api/clusters/sse",
  "GET /api/clusters/stats/history",
  "GET /api/clusters/stats/sse",
  "GET /api/clusters/{id}",
  "GET /api/clusters/{id}/logs",
  "GET /api/clusters/{id}/logs/sse",
  "GET /api/clusters/{id}/stats",
  "GET /api/clusters/{id}/stats/sse",
  "GET /api/deployments",
  "GET /api/deployments/settings",
  "GET /api/proxy",
  "GET /api/proxy/stats",
  "GET /api/status-page",
  "GET /api/update",
  "GET /api/users",
];

let viewerToken: string;

async function openApiDocument() {
  const response = await app.request("/openapi.json");

  return (await response.json()) as OpenAPIDocument;
}

function routed(isChange: boolean) {
  const routes = app.routes
    .filter(
      ({ method, path }) =>
        path.startsWith("/api/") && method !== "ALL" && READ_METHODS.has(method) !== isChange,
    )
    .map(({ method, path }) => `${method} ${path.replace(/:(\w+)(\{[^}]*\})?/g, "{$1}")}`);

  return [...new Set(routes)];
}

const behindUserAuth = (operation: Operation) =>
  operation.security?.some((scheme) => "bearerAuth" in scheme) ?? false;

async function operations() {
  const { paths } = await openApiDocument();

  return Object.entries(paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, operation]) => ({
      route: `${method.toUpperCase()} ${path}`,
      method: method.toUpperCase(),
      path,
      operation,
    })),
  );
}

async function changesBehindUserAuth() {
  const { paths } = await openApiDocument();

  return Object.entries(paths).flatMap(([path, operations]) =>
    Object.entries(operations)
      .filter(
        ([method, operation]) =>
          !READ_METHODS.has(method.toUpperCase()) && behindUserAuth(operation),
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
  it("documents every route", async () => {
    const documented = (await changesBehindUserAuth()).map(({ route }) => route);
    const allDocumented = (await operations()).map(({ route }) => route);

    expect(allDocumented).toEqual(expect.arrayContaining([...routed(true), ...routed(false)]));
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
        "POST /api/deployments/{id}/rollback",
        "PUT /api/deployments/settings",
        "PUT /api/bot/resources",
        "PUT /api/bot/healthcheck",
        "PUT /api/bot/networks",
        "PUT /api/status-page",
        "PUT /api/proxy",
        "POST /api/proxy/upgrade",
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
    expect(
      await prisma.activity.findMany({
        where: { actorId: VIEWER.id, action: { not: "auth.login" } },
      }),
    ).toEqual([]);
  });

  it("puts every change behind user auth, apart from the login and the CI webhooks", async () => {
    const unsecured = (await operations())
      .filter(
        ({ method, path, operation }) =>
          !READ_METHODS.has(method) &&
          !PUBLIC_PREFIXES.some((prefix) => path.startsWith(prefix)) &&
          !behindUserAuth(operation),
      )
      .map(({ route }) => route);

    expect(unsecured).toEqual([]);
  });

  it("only lets a viewer read the approved routes", async () => {
    const reads = (await operations())
      .filter(({ method, operation }) => READ_METHODS.has(method) && behindUserAuth(operation))
      .map(({ route }) => route)
      .toSorted();

    expect(reads).toEqual(VIEWER_READS);
  });

  it("lets a viewer read everything", async () => {
    for (const path of [
      "/auth/me",
      "/bot",
      "/clusters",
      "/alerts",
      "/alerts/webhook",
      "/users",
      "/activity",
      "/activity/actors",
    ]) {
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
