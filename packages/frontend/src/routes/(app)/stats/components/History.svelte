<script lang="ts">
  import type { ClusterStatsHistoryRange } from "@hallmaster/backend/schemas";
  import { CpuIcon, MemoryStickIcon } from "@lucide/svelte";

  import AreaStackChart from "#lib/components/AreaStackChart.svelte";
  import Widget from "#lib/components/Widget.svelte";
  import { getClustersStatsHistory } from "#lib/remotes/clusters.remote.ts";
  import clusterSeries from "#lib/utils/clusterSeries.ts";
  import formatBytes from "#lib/utils/formatBytes.ts";
  import formatPercentage from "#lib/utils/formatPercentage.ts";

  interface Props {
    range: ClusterStatsHistoryRange;
  }

  let { range }: Props = $props();

  let history = $derived(await getClustersStatsHistory(range));
  let empty = $derived(Object.keys(history?.clusters ?? {}).length === 0);
  let xDomain = $derived(history ? [new Date(history.from), new Date(history.to)] : undefined);

  let cpu = $derived(clusterSeries(history, ({ cpuPercentage }) => cpuPercentage / 100));
  let memory = $derived(clusterSeries(history, ({ memory }) => memory.usage));

  const header = {
    format: (date: Date) => date.toLocaleString([], { dateStyle: "short", timeStyle: "short" }),
  };
</script>

{#snippet placeholder()}
  <p class="m-auto text-sm text-surface-500">No stats stored over this period</p>
{/snippet}

<Widget
  icon={CpuIcon}
  title="CPU"
  value={`peak ${formatPercentage((history?.peak.cpuPercentage ?? 0) / 100)}`}
>
  {#if empty}
    {@render placeholder()}
  {:else}
    <AreaStackChart
      data={cpu}
      {xDomain}
      x="date"
      y="value"
      axis={false}
      props={{ tooltip: { header, item: { format: formatPercentage } } }}
    />
  {/if}
</Widget>

<Widget
  icon={MemoryStickIcon}
  title="Memory"
  value={`peak ${formatBytes(history?.peak.memoryUsage ?? 0)}`}
>
  {#if empty}
    {@render placeholder()}
  {:else}
    <AreaStackChart
      data={memory}
      {xDomain}
      x="date"
      y="value"
      axis={false}
      color="secondary"
      props={{ tooltip: { header, item: { format: formatBytes } } }}
    />
  {/if}
</Widget>
