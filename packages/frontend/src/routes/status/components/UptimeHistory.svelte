<script lang="ts">
  import type { PublicIncident, PublicUptimeDay } from "@hallmaster/backend/schemas";
  import { ActivityIcon } from "@lucide/svelte";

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
    <h2 id="uptime" class="flex items-center gap-1.5 h6">
      <ActivityIcon class="size-elem-lg text-primary-800-200" />
      Uptime
    </h2>
    <p class="text-xs text-surface-600-400">
      Past <span class="sm:hidden">{MOBILE_DAYS}</span><span class="max-sm:hidden"
        >{days.length}</span
      > days, across every shard
    </p>
  </div>

  <div
    class="mt-4 card border border-surface-200-800 preset-filled-surface-100-900 px-5 py-5 sm:px-6"
  >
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
              "h-full min-w-0 flex-1 rounded-[2px] transition-opacity outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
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
          class="pointer-events-none absolute bottom-full z-10 mb-2 w-64 max-w-full -translate-x-1/2 card border border-surface-300-700 bg-surface-50-950 p-3 text-sm shadow-lg"
          style:left={`${selected.left}px`}
          role="tooltip"
        >
          <p class="font-medium">{formatDay(day.date)}</p>
          <p class="mt-0.5 text-surface-700-300">
            {#if day.uptime !== null}
              {formatUptime(day.uptime)} uptime{day.maintenance ? ", with maintenance" : ""}
            {:else if day.maintenance}
              Under maintenance
            {:else}
              No data
            {/if}
          </p>

          {#if dayIncidents.length > 0}
            <ul class="mt-2 flex flex-col gap-1.5 border-t border-surface-200-800 pt-2">
              {#each dayIncidents as incident (incident.id)}
                <li class="flex justify-between gap-3">
                  <span class="min-w-0">{incident.title}</span>
                  {#if incident.resolvedAt !== incident.startedAt}
                    <span class="shrink-0 text-surface-600-400"
                      >{incidentDuration(incident, now)}</span
                    >
                  {/if}
                </li>
              {/each}
            </ul>
          {:else if day.uptime !== null}
            <p class="mt-2 border-t border-surface-200-800 pt-2 text-surface-600-400">
              No incidents
            </p>
          {/if}
        </div>
      {/if}
    </div>

    <div
      class="mt-2 flex items-center gap-3 text-xs whitespace-nowrap text-surface-600-400 max-sm:gap-2 max-sm:text-[0.625rem]"
    >
      <span class="sm:hidden">{MOBILE_DAYS} days ago</span>
      <span class="max-sm:hidden">{days.length} days ago</span>
      <span class="h-px flex-1 bg-surface-200-800"></span>
      <span class="text-surface-700-300">
        {#if uptime === null}
          No data
        {:else}
          {formatUptime(uptime)}
          <span class="sm:hidden">over {days.length} days</span>
          <span class="max-sm:hidden">uptime</span>
        {/if}
      </span>
      <span class="h-px flex-1 bg-surface-200-800"></span>
      <span>Today</span>
    </div>
  </div>
</section>
