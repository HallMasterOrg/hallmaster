<script lang="ts">
  import type { Cluster } from "@hallmaster/backend/schemas";
  import { LogsIcon } from "@lucide/svelte";

  import ClusterLogs from "#lib/components/ClusterLogs.svelte";
  import LiveQueryPing from "#lib/components/LiveQueryPing.svelte";
  import Widget from "#lib/components/Widget.svelte";
  import type ClusterFeed from "#lib/utils/ClusterFeed.svelte.ts";

  interface Props {
    id: Cluster["id"];
    feed: ClusterFeed;
  }

  let { id, feed }: Props = $props();
</script>

<Widget icon={LogsIcon} title="Logs" class="overflow-y-hidden">
  {#snippet action()}
    <LiveQueryPing query={feed} variant="short" />
  {/snippet}
  <ClusterLogs logs={feed.logs.get(id)} style="scrollbar-width: thin;" class="text-2xs" />
</Widget>
