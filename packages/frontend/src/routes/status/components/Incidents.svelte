<script lang="ts">
  import type { PublicIncident } from "@hallmaster/backend/schemas";
  import { BellRingIcon, CircleAlertIcon, HistoryIcon, TriangleAlertIcon } from "@lucide/svelte";

  import {
    dayKey,
    formatDay,
    formatShortDay,
    incidentDuration,
    incidentTime,
    incidentTones,
    toneFill,
    toneText,
  } from "../format.ts";

  interface Props {
    incidents: PublicIncident[];
    now: number;
  }

  const PAST_DAYS = 14;
  const DAY = 86_400_000;

  let { incidents, now }: Props = $props();

  const ongoing = $derived(incidents.filter(({ resolvedAt }) => resolvedAt === null));
  const days = $derived(
    Array.from({ length: PAST_DAYS }, (_, index) => {
      const date = dayKey(now - index * DAY);

      return {
        date,
        incidents: incidents.filter(
          ({ startedAt, resolvedAt }) =>
            resolvedAt !== null && dayKey(Date.parse(startedAt)) === date,
        ),
      };
    }),
  );
</script>

{#if ongoing.length > 0}
  <section class="flex flex-col gap-4" aria-labelledby="ongoing-incidents">
    <h2 id="ongoing-incidents" class="flex items-center gap-1.5 h6">
      <BellRingIcon class="size-elem-lg text-primary-800-200" />
      Ongoing incidents
    </h2>
    <ul class="flex flex-col gap-2">
      {#each ongoing as incident (incident.id)}
        <li
          class="flex flex-wrap items-center gap-x-3 gap-y-1 card border border-surface-200-800 preset-filled-surface-100-900 px-4 py-2"
        >
          <span class={["badge font-bold", toneFill[incidentTones[incident.kind]]]}>
            <BellRingIcon />
            ongoing
          </span>
          <p class="grow font-bold text-surface-800-200">{incident.title}</p>
          <p class="text-xs text-surface-600-400">
            Since {incidentTime(incident)} · {incidentDuration(incident, now)}
          </p>
        </li>
      {/each}
    </ul>
  </section>
{/if}

<section class="flex flex-col gap-4" aria-labelledby="past-incidents">
  <h2 id="past-incidents" class="flex items-center gap-1.5 h6">
    <HistoryIcon class="size-elem-lg text-primary-800-200" />
    Past incidents
  </h2>

  <ol
    class="divide-y divide-surface-200-800 card border border-surface-200-800 preset-filled-surface-100-900"
  >
    {#each days as day (day.date)}
      <li class="grid grid-cols-[4.5rem_1fr] gap-x-4 px-4 py-3 sm:grid-cols-[5rem_1fr] sm:gap-x-6">
        <h3 class="text-sm font-bold text-surface-700-300">
          <time datetime={day.date} title={formatDay(day.date)}>{formatShortDay(day.date)}</time>
        </h3>

        {#if day.incidents.length === 0}
          <p class="text-sm text-surface-600-400">No incidents</p>
        {:else}
          <ul class="flex flex-col gap-3">
            {#each day.incidents as incident (incident.id)}
              {@const tone = incidentTones[incident.kind]}
              <li class="flex gap-2">
                {#if tone === "down"}
                  <CircleAlertIcon class={["mt-0.5 size-elem-sm shrink-0", toneText[tone]]} />
                {:else}
                  <TriangleAlertIcon class={["mt-0.5 size-elem-sm shrink-0", toneText[tone]]} />
                {/if}
                <div class="min-w-0">
                  <p class="text-sm font-bold text-surface-800-200">{incident.title}</p>
                  <p class="text-xs text-surface-600-400">
                    {incidentTime(incident)}
                    {#if incident.resolvedAt !== incident.startedAt}
                      · lasted {incidentDuration(incident, now)}
                    {/if}
                  </p>
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </li>
    {/each}
  </ol>
</section>
