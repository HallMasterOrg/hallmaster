<script lang="ts">
  import type { PublicIncident } from "@hallmaster/backend/schemas";

  import {
    dayKey,
    formatDay,
    incidentDuration,
    incidentTime,
    incidentTones,
    toneBorder,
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

{#snippet details(incident: PublicIncident)}
  <p class={["font-medium", toneText[incidentTones[incident.kind]]]}>{incident.title}</p>
  <p class="mt-0.5 text-sm text-(--muted)">
    {incident.resolvedAt === null ? "Since " : ""}{incidentTime(incident)}
    {#if incident.resolvedAt !== incident.startedAt}
      <span class="text-(--faint)">·</span>
      {incidentDuration(incident, now)}
    {/if}
  </p>
{/snippet}

{#if ongoing.length > 0}
  <section aria-labelledby="ongoing-incidents">
    <h2 id="ongoing-incidents" class="text-base font-semibold">Ongoing incidents</h2>
    <ul class="mt-4 flex flex-col gap-4">
      {#each ongoing as incident (incident.id)}
        <li class={["border-l-2 py-0.5 pl-4", toneBorder[incidentTones[incident.kind]]]}>
          {@render details(incident)}
        </li>
      {/each}
    </ul>
  </section>
{/if}

<section aria-labelledby="past-incidents">
  <h2 id="past-incidents" class="text-base font-semibold">Past incidents</h2>

  <ol class="mt-2">
    {#each days as day (day.date)}
      <li class="py-4">
        <h3 class="border-b border-(--line) pb-2 text-sm font-medium">{formatDay(day.date)}</h3>

        {#if day.incidents.length === 0}
          <p class="pt-3 text-sm text-(--faint)">No incidents reported.</p>
        {:else}
          <ul class="flex flex-col gap-4 pt-3">
            {#each day.incidents as incident (incident.id)}
              <li>{@render details(incident)}</li>
            {/each}
          </ul>
        {/if}
      </li>
    {/each}
  </ol>
</section>
