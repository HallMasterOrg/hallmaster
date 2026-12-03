<script lang="ts">
  import type { Cluster, ClusterStats } from "@hallmaster/backend/schemas";
  import { CpuIcon } from "@lucide/svelte";
  import { onMount } from "svelte";

  import LiveAreaChart from "#lib/components/LiveAreaChart.svelte";
  import Widget from "#lib/components/Widget.svelte";
  import { getClusterStatsLive } from "#lib/remotes/clusters.remote.ts";
  import follow from "#lib/utils/follow.ts";
  import formatPercentage from "#lib/utils/formatPercentage.ts";
  import handleLiveError from "#lib/utils/handleLiveError.ts";

  interface Props {
    id: Cluster["id"];
  }

  let { id }: Props = $props();

  let value = $state<{
    date: Date;
    value: ClusterStats["cpuPercentage"];
  }>();

  onMount(() => {
    let unmounted = false;
    (async () => {
      for await (const { date, cpuPercentage } of follow(getClusterStatsLive(id))) {
        if (unmounted) break;
        value = { date, value: cpuPercentage / 100 };
      }
    })().catch(handleLiveError);

    return () => (unmounted = true);
  });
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
