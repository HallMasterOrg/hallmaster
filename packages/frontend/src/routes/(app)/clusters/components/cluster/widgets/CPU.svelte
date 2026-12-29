<script lang="ts">
  import type { Cluster } from "@hallmaster/backend/schemas";
  import { CpuIcon } from "@lucide/svelte";

  import LiveAreaChart from "#lib/components/LiveAreaChart.svelte";
  import Widget from "#lib/components/Widget.svelte";
  import type ClusterFeed from "#lib/utils/ClusterFeed.svelte.ts";
  import formatPercentage from "#lib/utils/formatPercentage.ts";

  interface Props {
    id: Cluster["id"];
    feed: ClusterFeed;
  }

  let { id, feed }: Props = $props();

  let stats = $derived(feed.stats.get(id));
  let value = $derived(stats && { date: stats.date, value: stats.cpuPercentage / 100 });
</script>

<Widget
  icon={CpuIcon}
  title="CPU"
  value={formatPercentage(value?.value ?? 0)}
  class="border border-surface-200-800 bg-surface-50-950 p-2"
>
  <LiveAreaChart
    {value}
    x="date"
    y="value"
    axis={false}
    props={{
      tooltip: {
        item: {
          format: formatPercentage,
          label: "CPU Usage",
        },
      },
    }}
  />
</Widget>
