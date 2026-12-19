<script lang="ts">
  import type { ClustersStats } from "@hallmaster/backend/schemas";
  import { CpuIcon } from "@lucide/svelte";
  import { onMount, type ComponentProps } from "svelte";

  import LiveAreaStackChart from "#lib/components/LiveAreaStackChart.svelte";
  import Widget from "#lib/components/Widget.svelte";
  import { getClustersStatsLive } from "#lib/remotes/clusters.remote.ts";
  import follow from "#lib/utils/follow.ts";
  import formatPercentage from "#lib/utils/formatPercentage.ts";
  import handleLiveError from "#lib/utils/handleLiveError.ts";

  let value = $state<ComponentProps<LiveAreaStackChart["value"]>>();

  onMount(() => {
    let unmounted = false;
    (async () => {
      for await (const { date, ...stats } of follow(getClustersStatsLive({ interval: 1 }))) {
        if (unmounted) break;
        value = Object.fromEntries(
          Object.entries(stats as ClustersStats).map(([key, { cpuPercentage }]) => [
            `Cluster ${key.padStart(2, "0")}`,
            { date, value: cpuPercentage / 100 },
          ]),
        );
      }
    })().catch(handleLiveError);

    return () => (unmounted = true);
  });

  let sum = $derived.by<ClustersStats[number]["cpuPercentage"]>(() => {
    if (!value) return 0;

    return Object.values(value).reduce((acc, { value }) => acc + value, 0);
  });
</script>

<Widget icon={CpuIcon} title="CPU" value={formatPercentage(sum)}>
  <LiveAreaStackChart
    {value}
    x="date"
    y="value"
    axis={false}
    props={{ tooltip: { item: { format: formatPercentage } } }}
  />
</Widget>
