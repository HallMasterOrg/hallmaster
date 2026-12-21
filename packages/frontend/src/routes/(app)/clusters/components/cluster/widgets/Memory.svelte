<script lang="ts">
  import type { Cluster, ClusterStats } from "@hallmaster/backend/schemas";
  import { MemoryStickIcon } from "@lucide/svelte";
  import { onMount } from "svelte";

  import LiveAreaChart from "#lib/components/LiveAreaChart.svelte";
  import Widget from "#lib/components/Widget.svelte";
  import { getResources } from "#lib/remotes/bot.remote.ts";
  import { getClusterStatsLive } from "#lib/remotes/clusters.remote.ts";
  import follow from "#lib/utils/follow.ts";
  import formatBytes from "#lib/utils/formatBytes.ts";
  import formatPercentage from "#lib/utils/formatPercentage.ts";
  import handleLiveError from "#lib/utils/handleLiveError.ts";

  interface Props {
    id: Cluster["id"];
  }

  let { id }: Props = $props();

  const resources = getResources();

  let value = $state<{
    date: Date;
    value: ClusterStats["memory"]["usage"];
  }>();

  onMount(() => {
    let unmounted = false;
    (async () => {
      for await (const { date, memory } of follow(getClusterStatsLive(id))) {
        if (unmounted) break;
        value = {
          date,
          value: memory.usage,
        };
      }
    })().catch(handleLiveError);

    return () => (unmounted = true);
  });

  let usage = $derived(value?.value ?? 0);
  let limit = $derived(
    resources.current?.unsynced.includes(id)
      ? 0
      : (resources.current?.memoryLimitMb ?? 0) * 1024 * 1024,
  );
</script>

<Widget
  icon={MemoryStickIcon}
  title="Memory"
  value={limit > 0
    ? `${formatBytes(usage)} of ${formatBytes(limit)} · ${formatPercentage(usage / limit)}`
    : formatBytes(usage)}
>
  <LiveAreaChart
    {value}
    x="date"
    y="value"
    axis={false}
    color="var(--color-secondary-500)"
    props={{
      tooltip: {
        item: { format: formatBytes, label: "Memory Usage" },
      },
    }}
  />
</Widget>
