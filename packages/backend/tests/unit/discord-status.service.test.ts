import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import DiscordStatusService from "#services/discord-status.service";

const fetchMock = vi.fn<typeof fetch>();

function component(name: string, status = "operational") {
  return { id: name.toLowerCase(), name, status };
}

function incident(id: string, name: string, components: string[]) {
  return {
    id,
    name,
    status: "investigating",
    impact: "major",
    created_at: "2026-12-20T10:00:00.000-08:00",
    started_at: "2026-12-20T09:55:00.000-08:00",
    shortlink: "https://stspg.io/abc",
    components: components.map((name) => component(name, "major_outage")),
  };
}

function respond(body: unknown, status = 200) {
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("Discord platform status", () => {
  it("keeps the services a bot relies on", async () => {
    respond({
      status: { indicator: "minor" },
      components: [
        component("API"),
        component("Voice", "major_outage"),
        component("Gateway", "degraded_performance"),
      ],
      incidents: [],
    });

    expect(await DiscordStatusService.getPlatformStatus()).toEqual({
      components: [
        { name: "Gateway", state: "DEGRADED" },
        { name: "API", state: "OPERATIONAL" },
      ],
      incidents: [],
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://discordstatus.com/api/v2/summary.json",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("keeps the incidents about the gateway, the API or Discord as a whole", async () => {
    respond({
      components: [component("Gateway", "major_outage"), component("API")],
      incidents: [
        incident("gw1", "Gateway connection issues", ["Gateway"]),
        incident("pay1", "Payments are delayed", ["Payments"]),
        incident("all1", "Discord is down", []),
      ],
    });

    expect((await DiscordStatusService.getPlatformStatus()).incidents).toEqual([
      {
        id: "gw1",
        name: "Gateway connection issues",
        impact: "major",
        url: "https://discordstatus.com/incidents/gw1",
        startedAt: "2026-12-20T17:55:00.000Z",
      },
      expect.objectContaining({ id: "all1", name: "Discord is down" }),
    ]);
  });

  it("reads an unknown state as degraded", async () => {
    respond({ components: [component("Gateway", "something_new")], incidents: [] });

    expect((await DiscordStatusService.getPlatformStatus()).components).toEqual([
      { name: "Gateway", state: "DEGRADED" },
    ]);
  });

  it("fails when discordstatus.com does not answer as expected", async () => {
    respond({}, 503);
    await expect(DiscordStatusService.getPlatformStatus()).rejects.toThrow();

    respond({ unexpected: true });
    await expect(DiscordStatusService.getPlatformStatus()).rejects.toThrow();
  });

  it("does not link an incident outside discordstatus.com", async () => {
    respond({
      components: [],
      incidents: [incident("../../evil.example", "Spoofed", ["Gateway"])],
    });

    await expect(DiscordStatusService.getPlatformStatus()).rejects.toThrow();
  });
});
