import z from "zod";

import type { DiscordComponentState, DiscordPlatformStatus } from "#schemas/status-page.schema";

const SUMMARY_URL = "https://discordstatus.com/api/v2/summary.json";
const INCIDENT_URL = "https://discordstatus.com/incidents";
const TIMEOUT = 3_000;
const WATCHED = ["Gateway", "API"] as const;

const STATES: Record<string, DiscordComponentState> = {
  operational: "OPERATIONAL",
  degraded_performance: "DEGRADED",
  partial_outage: "PARTIAL_OUTAGE",
  major_outage: "MAJOR_OUTAGE",
  under_maintenance: "MAINTENANCE",
};

const SummarySchema = z.object({
  components: z.array(z.object({ name: z.string(), status: z.string() })),
  incidents: z.array(
    z.object({
      id: z.string().regex(/^\w+$/),
      name: z.string(),
      impact: z.enum(["none", "minor", "major", "critical", "maintenance"]),
      started_at: z.string().nullish(),
      created_at: z.string(),
      components: z
        .array(z.object({ name: z.string() }))
        .optional()
        .default([]),
    }),
  ),
});

function watched(name: string): name is (typeof WATCHED)[number] {
  return (WATCHED as readonly string[]).includes(name);
}

export default class DiscordStatusService {
  public static async getPlatformStatus(): Promise<DiscordPlatformStatus> {
    const response = await fetch(SUMMARY_URL, { signal: AbortSignal.timeout(TIMEOUT) });
    if (!response.ok) throw new Error(`discordstatus.com returned a ${response.status}`);

    const summary = SummarySchema.parse(await response.json());

    return {
      components: WATCHED.flatMap((name) => {
        const component = summary.components.find((candidate) => candidate.name === name);

        return component === undefined
          ? []
          : [{ name, state: STATES[component.status] ?? "DEGRADED" }];
      }),
      incidents: summary.incidents
        .filter(
          ({ components }) =>
            components.length === 0 || components.some(({ name }) => watched(name)),
        )
        .map(({ id, name, impact, started_at, created_at }) => ({
          id,
          name,
          impact,
          url: `${INCIDENT_URL}/${id}`,
          startedAt: new Date(started_at ?? created_at).toISOString(),
        })),
    };
  }
}
