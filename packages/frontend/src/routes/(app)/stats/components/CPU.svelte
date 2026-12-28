<script lang="ts">
  import type { ClustersStatsHistory } from "@hallmaster/backend/schemas";
  import { CpuIcon } from "@lucide/svelte";
  import { onMount } from "svelte";

  import LiveAreaStackChart from "#lib/components/LiveAreaStackChart.svelte";
  import Widget from "#lib/components/Widget.svelte";
  import { getClustersStatsLive } from "#lib/remotes/clusters.remote.ts";
  import clusterSeries, { clusterLabel, type SeriesPoint } from "#lib/utils/clusterSeries.ts";
  import follow from "#lib/utils/follow.ts";
  import formatPercentage from "#lib/utils/formatPercentage.ts";
  import handleLiveError from "#lib/utils/handleLiveError.ts";

  interface Props {
    history: ClustersStatsHistory | null;
  }

  let { history }: Props = $props();

  let value = $state.raw<Record<string, SeriesPoint>>();
  let past = $derived(clusterSeries(history, ({ cpuPercentage }) => cpuPercentage / 100));

  onMount(() => {
    let unmounted = false;
    (async () => {
      for await (const { date, stats } of follow(getClustersStatsLive({ interval: 1 }))) {
        if (unmounted) break;
        value = Object.fromEntries(
          Object.entries(stats).map(([key, { cpuPercentage }]) => [
            clusterLabel(key),
            { date, value: cpuPercentage / 100 },
          ]),
        );
      }
    })().catch(handleLiveError);

    return () => (unmounted = true);
  });

  let sum = $derived.by(() => {
    if (!value) return 0;

    return Object.values(value).reduce((acc, { value }) => acc + value, 0);
  });
</script>

<Widget icon={CpuIcon} title="CPU" value={formatPercentage(sum)}>
  <LiveAreaStackChart
    {value}
    history={past}
    x="date"
    y="value"
    axis={false}
    props={{ tooltip: { item: { format: formatPercentage } } }}
  />
</Widget>
