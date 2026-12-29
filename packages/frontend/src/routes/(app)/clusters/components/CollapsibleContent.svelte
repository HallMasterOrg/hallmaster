<script lang="ts">
  import type { Cluster } from "@hallmaster/backend/schemas";
  import { Collapsible } from "@skeletonlabs/skeleton-svelte";
  import { slide } from "svelte/transition";

  import type ClusterFeed from "#lib/utils/ClusterFeed.svelte.ts";

  import ClusterCPU from "./cluster/widgets/CPU.svelte";
  import ClusterLogs from "./cluster/widgets/Logs.svelte";
  import ClusterMemory from "./cluster/widgets/Memory.svelte";
  import ClusterShards from "./cluster/widgets/Shards.svelte";

  interface Props {
    cluster: Cluster;
    feed: ClusterFeed;
    open: boolean;
  }

  let { cluster, feed, open }: Props = $props();
</script>

<Collapsible.Content>
  {#snippet element(attributes)}
    <!-- Forced to use a custom open variable as attributes.hidden is not reliable with svelte boundaries -->
    {#if open}
      <div
        {...attributes}
        class={[
          "grid w-full grid-cols-1 gap-2 p-2 lg:grid-cols-2",
          "p-2 *:border *:border-surface-200-800 *:bg-surface-50-950",
        ]}
        transition:slide
      >
        <ClusterShards shards={cluster.shardIds} />
        <ClusterLogs id={cluster.id} {feed} />
        {#if cluster.status !== "STOPPED"}
          <ClusterCPU id={cluster.id} {feed} />
          <ClusterMemory id={cluster.id} {feed} />
        {/if}
      </div>
    {/if}
  {/snippet}
</Collapsible.Content>
