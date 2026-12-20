<script lang="ts">
  import { PlusIcon } from "@lucide/svelte";

  import BoundaryFailed from "#lib/components/BoundaryFailed.svelte";
  import { getClusters } from "#lib/remotes/clusters.remote.ts";
  import { LayoutManager } from "#lib/utils/LayoutManager.svelte.ts";

  import Actions from "./components/Actions.svelte";
  import Cluster from "./components/Cluster.svelte";
  import RecommendedShards from "./components/RecommendedShards.svelte";
</script>

{#snippet actionRow(layout?: LayoutManager)}
  <div class="flex flex-wrap items-center justify-between gap-2">
    <RecommendedShards {layout} />
    <Actions {layout} />
  </div>
{/snippet}

<svelte:boundary>
  {let data = $derived(await getClusters())}
  {let layout = $derived(new LayoutManager(data))}

  {@render actionRow(layout)}

  <div class="grid grid-cols-1 gap-2 lg:grid-cols-2 xl:grid-cols-3">
    {#each layout.clusters as cluster, index}
      <Cluster {index} {layout} {cluster} />
    {/each}

    <button
      class="btn flex aspect-video rounded-lg bg-surface-50-950 text-surface-700-300 btn-lg hover:text-primary-700-300"
      aria-label="Add a cluster"
      onclick={() => layout.add()}
    >
      <PlusIcon />
    </button>
  </div>

  {#snippet pending()}
    {@render actionRow()}

    <div class="grid grid-cols-1 gap-2 lg:grid-cols-2 xl:grid-cols-3">
      {#each { length: 6 }}
        <div class="flex aspect-video placeholder animate-pulse"></div>
      {/each}
    </div>
  {/snippet}

  {#snippet failed(error, reset)}
    <BoundaryFailed {error} {reset} />
  {/snippet}
</svelte:boundary>
