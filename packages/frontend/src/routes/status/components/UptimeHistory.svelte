<script lang="ts">
  import type { PublicIncident, PublicUptimeDay } from "@hallmaster/backend/schemas";

  import {
    dayTone,
    formatDay,
    formatUptime,
    incidentDuration,
    overlapsDay,
    toneBar,
  } from "../format.ts";

  interface Props {
    days: PublicUptimeDay[];
    uptime: number | null;
    incidents: PublicIncident[];
    now: number;
  }

  const MOBILE_DAYS = 30;
  const TOOLTIP_WIDTH = 256;

  let { days, uptime, incidents, now }: Props = $props();

  let strip = $state<HTMLDivElement>();
  let selected = $state<{ index: number; left: number }>();

  const day = $derived(selected === undefined ? undefined : days[selected.index]);
  const dayIncidents = $derived(
    day === undefined ? [] : incidents.filter((incident) => overlapsDay(incident, day.date, now)),
  );

  function select(index: number, bar: HTMLElement) {
    const width = strip?.clientWidth ?? 0;
    const center = bar.offsetLeft + bar.offsetWidth / 2;
    const half = Math.min(TOOLTIP_WIDTH, width) / 2;

    selected = { index, left: Math.min(Math.max(center, half), width - half) };
  }

  function describe(entry: PublicUptimeDay) {
    if (entry.uptime === null) {
      return `${formatDay(entry.date)}: ${entry.maintenance ? "maintenance" : "no data"}`;
    }

    return `${formatDay(entry.date)}: ${formatUptime(entry.uptime)} uptime`;
  }
</script>

<svelte:window
  onpointerdown={(event) => {
    if (!(event.target instanceof Node && strip?.contains(event.target))) selected = undefined;
  }}
/>

<section aria-labelledby="uptime">
  <div class="flex items-baseline justify-between gap-4">
    <h2 id="uptime" class="text-base font-semibold">Uptime</h2>
    <p class="text-xs text-(--faint)">
      Past <span class="sm:hidden">{MOBILE_DAYS}</span><span class="max-sm:hidden"
        >{days.length}</span
      > days, across every shard
    </p>
  </div>

  <div class="mt-4 rounded-md border border-(--line) px-5 py-5 sm:px-6">
    <div
      bind:this={strip}
      class="relative"
      role="group"
      aria-label="Uptime per day"
      onmouseleave={() => (selected = undefined)}
    >
      <div class="flex h-9 gap-0.5">
        {#each days as entry, index (entry.date)}
          <button
            type="button"
            class={[
              "h-full min-w-0 flex-1 rounded-[2px] transition-opacity outline-none focus-visible:ring-2 focus-visible:ring-(--ink)",
              toneBar[dayTone(entry)],
              index < days.length - MOBILE_DAYS && "max-sm:hidden",
              selected !== undefined && selected.index !== index && "opacity-60",
            ]}
            aria-label={describe(entry)}
            onmouseenter={(event) => select(index, event.currentTarget)}
            onfocus={(event) => select(index, event.currentTarget)}
            onclick={(event) => select(index, event.currentTarget)}
            onblur={() => (selected = undefined)}
          ></button>
        {/each}
      </div>

      {#if day !== undefined && selected !== undefined}
        <div
          class="pointer-events-none absolute bottom-full z-10 mb-2 w-64 max-w-full -translate-x-1/2 rounded-md border border-(--line) bg-(--page) p-3 text-sm shadow-[0_4px_16px_rgb(0_0_0/0.08)]"
          style:left={`${selected.left}px`}
          role="tooltip"
        >
          <p class="font-medium">{formatDay(day.date)}</p>
          <p class="mt-0.5 text-(--muted)">
            {#if day.uptime !== null}
              {formatUptime(day.uptime)} uptime{day.maintenance ? ", with maintenance" : ""}
            {:else if day.maintenance}
              Under maintenance
            {:else}
              No data
            {/if}
          </p>

          {#if dayIncidents.length > 0}
            <ul class="mt-2 flex flex-col gap-1.5 border-t border-(--line) pt-2">
              {#each dayIncidents as incident (incident.id)}
                <li class="flex justify-between gap-3">
                  <span class="min-w-0">{incident.title}</span>
                  {#if incident.resolvedAt !== incident.startedAt}
                    <span class="shrink-0 text-(--faint)">{incidentDuration(incident, now)}</span>
                  {/if}
                </li>
              {/each}
            </ul>
          {:else if day.uptime !== null}
            <p class="mt-2 border-t border-(--line) pt-2 text-(--faint)">No incidents</p>
          {/if}
        </div>
      {/if}
    </div>

    <div class="mt-2 flex items-center gap-3 text-xs text-(--faint)">
      <span class="sm:hidden">{MOBILE_DAYS} days ago</span>
      <span class="max-sm:hidden">{days.length} days ago</span>
      <span class="h-px flex-1 bg-(--line)"></span>
      <span class="text-(--muted)">
        {#if uptime === null}
          No data
        {:else}
          {formatUptime(uptime)}
          <span class="sm:hidden">over {days.length} days</span>
          <span class="max-sm:hidden">uptime</span>
        {/if}
      </span>
      <span class="h-px flex-1 bg-(--line)"></span>
      <span>Today</span>
    </div>
  </div>
</section>
