<script lang="ts">
  import type { PublicCluster } from "@hallmaster/backend/schemas";

  import {
    clusterName,
    clusterStates,
    formatMoment,
    shardRanges,
    toneDot,
    toneSoft,
    toneText,
  } from "../format.ts";

  interface Props {
    clusters: PublicCluster[];
    highlighted: number | undefined;
  }

  const TOOLTIP_WIDTH = 240;

  let { clusters, highlighted }: Props = $props();

  let grid = $state<HTMLUListElement>();
  let selected = $state<{ id: number; left: number; top: number }>();

  const cluster = $derived(clusters.find(({ id }) => id === selected?.id));
  const shown = $derived(
    (["OPERATIONAL", "DEGRADED", "OUTAGE", "MAINTENANCE"] as const).filter((state) =>
      clusters.some((cluster) => cluster.state === state),
    ),
  );

  function select(id: number, tile: HTMLElement) {
    const width = grid?.clientWidth ?? 0;
    const center = tile.offsetLeft + tile.offsetWidth / 2;
    const half = Math.min(TOOLTIP_WIDTH, width) / 2;

    selected = { id, left: Math.min(Math.max(center, half), width - half), top: tile.offsetTop };
  }

  function sinceText({ state, since }: PublicCluster) {
    if (since === null) return null;

    return `${state === "MAINTENANCE" ? "Stopped" : clusterStates[state].label} since ${formatMoment(since)}`;
  }
</script>

<svelte:window
  onpointerdown={(event) => {
    if (!(event.target instanceof Node && grid?.contains(event.target))) selected = undefined;
  }}
/>

<div class="relative">
  <ul
    bind:this={grid}
    class="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1.5"
    onmouseleave={() => (selected = undefined)}
  >
    {#each clusters as entry (entry.id)}
      {@const health = clusterStates[entry.state]}
      <li>
        <button
          type="button"
          class={[
            "flex h-10 w-full items-center justify-center rounded-base text-sm font-bold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
            toneSoft[health.tone],
            highlighted === entry.id &&
              "ring-2 ring-primary-500 ring-offset-2 ring-offset-surface-100-900",
          ]}
          aria-label={`${clusterName(entry.id)}, ${shardRanges(entry.shardIds)}: ${health.label}`}
          onmouseenter={(event) => select(entry.id, event.currentTarget)}
          onfocus={(event) => select(entry.id, event.currentTarget)}
          onclick={(event) => select(entry.id, event.currentTarget)}
          onblur={() => (selected = undefined)}
        >
          {entry.id}
        </button>
      </li>
    {/each}
  </ul>

  {#if cluster !== undefined && selected !== undefined}
    {@const health = clusterStates[cluster.state]}
    {@const since = sinceText(cluster)}
    <div
      class="pointer-events-none absolute z-10 w-60 max-w-full card border border-surface-300-700 bg-surface-50-950 p-3 text-sm shadow-lg"
      style:left={`${selected.left}px`}
      style:top={`${selected.top}px`}
      style:translate="-50% calc(-100% - 0.5rem)"
      role="tooltip"
    >
      <div class="flex items-baseline justify-between gap-3">
        <p class="font-medium">{clusterName(cluster.id)}</p>
        <p class={toneText[health.tone]}>{health.label}</p>
      </div>
      <p class="mt-0.5 text-surface-700-300">{shardRanges(cluster.shardIds)}</p>
      {#if since !== null}
        <p class="mt-2 border-t border-surface-200-800 pt-2 text-surface-600-400">{since}</p>
      {/if}
    </div>
  {/if}
</div>

<ul class="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-xs text-surface-700-300">
  {#each shown as state (state)}
    <li class="flex items-center gap-1.5">
      <span class={["size-2 rounded-full", toneDot[clusterStates[state].tone]]}></span>
      {clusterStates[state].label}
    </li>
  {/each}
</ul>
