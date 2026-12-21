<script lang="ts">
  import type { Cluster } from "@hallmaster/backend/schemas";
  import { EyeOffIcon, SquareArrowUpRightExitIcon } from "@lucide/svelte";
  import { Collapsible } from "@skeletonlabs/skeleton-svelte";
  import { onMount } from "svelte";

  import BoundaryFailed from "#lib/components/BoundaryFailed.svelte";
  import { getActiveAlerts } from "#lib/remotes/alerts.remote.ts";
  import { getUser } from "#lib/remotes/auth.remote.ts";
  import {
    getClusters,
    getClustersLive,
    getOutdatedClusters,
  } from "#lib/remotes/clusters.remote.ts";
  import canEdit from "#lib/utils/canEdit.ts";
  import follow from "#lib/utils/follow.ts";
  import handleLiveError from "#lib/utils/handleLiveError.ts";

  import ActionRow from "./components/ActionRow.svelte";
  import ClusterActions from "./components/cluster/QuickActions.svelte";
  import CollapsibleContent from "./components/CollapsibleContent.svelte";
  import CollapsibleTrigger from "./components/CollapsibleTrigger.svelte";

  let query = getClusters();
  const activeAlerts = getActiveAlerts();
  let alerts = $derived(await activeAlerts);
  const outdated = getOutdatedClusters();
  let outdatedIds = $derived(await outdated);
  let editable = $derived(canEdit(await getUser()));
  onMount(() => {
    let unmounted = false;
    (async () => {
      for await (const live of follow(getClustersLive())) {
        if (unmounted) break;
        query.set(live);
        void activeAlerts.refresh();
        void outdated.refresh();
      }
    })().catch(handleLiveError);

    return () => (unmounted = true);
  });

  let group = $state<Cluster["id"][]>([]);
</script>

<div class="flex flex-col gap-4">
  {#if editable}
    <ActionRow bind:group />
  {/if}

  <div class="flex flex-col gap-4">
    <svelte:boundary>
      {#each await query as cluster (cluster.id)}
        {let open = $state(false)}

        <Collapsible
          class="card preset-filled-surface-100-900"
          onOpenChange={(details) => (open = details.open)}
        >
          <div
            class="sticky top-0 z-10 flex w-full items-center justify-between rounded-xl border border-surface-200-800 preset-filled-surface-100-900 px-4 py-2 shadow-lg"
          >
            {#if editable}
              <input
                type="checkbox"
                class="checkbox"
                value={cluster.id}
                aria-label={`select-cluster-${cluster.id}`}
                bind:group
              />
            {/if}
            <CollapsibleTrigger
              {cluster}
              alerts={alerts.filter(({ clusterId }) => clusterId === cluster.id)}
              outdated={outdatedIds.includes(cluster.id)}
            />
            {#if editable}
              <ClusterActions id={cluster.id} status={cluster.status} />
            {/if}
          </div>

          <CollapsibleContent {cluster} {open} />
        </Collapsible>
      {:else}
        <div class="flex flex-col items-center self-center">
          <EyeOffIcon class="size-elem-5xl text-primary-600-400" />
          <p class="text-lg font-bold">No clusters</p>
          {#if editable}
            <a href="/layout" class="btn preset-filled-primary-500 btn-sm">
              <span>Setup</span>
              <SquareArrowUpRightExitIcon />
            </a>
          {/if}
        </div>
      {/each}

      {#snippet pending()}
        {#each { length: 6 }}
          <div class="h-14 placeholder animate-pulse"></div>
        {/each}
      {/snippet}

      {#snippet failed(error, reset)}
        <BoundaryFailed {error} {reset} />
      {/snippet}
    </svelte:boundary>
  </div>
</div>
