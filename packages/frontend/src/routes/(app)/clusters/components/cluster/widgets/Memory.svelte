<script lang="ts">
  import type { Cluster } from "@hallmaster/backend/schemas";
  import { MemoryStickIcon } from "@lucide/svelte";

  import LiveAreaChart from "#lib/components/LiveAreaChart.svelte";
  import Widget from "#lib/components/Widget.svelte";
  import { getResources } from "#lib/remotes/bot.remote.ts";
  import type ClusterFeed from "#lib/utils/ClusterFeed.svelte.ts";
  import formatBytes from "#lib/utils/formatBytes.ts";
  import formatPercentage from "#lib/utils/formatPercentage.ts";

  interface Props {
    id: Cluster["id"];
    feed: ClusterFeed;
  }

  let { id, feed }: Props = $props();

  const resources = getResources();

  let stats = $derived(feed.stats.get(id));
  let value = $derived(stats && { date: stats.date, value: stats.memory.usage });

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
