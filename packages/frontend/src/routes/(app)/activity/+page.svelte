<script lang="ts">
  import { page } from "$app/state";
  import { ActivityQuerySchema } from "@hallmaster/backend/schemas";

  import BoundaryFailed from "#lib/components/BoundaryFailed.svelte";

  import Filters from "./components/Filters.svelte";
  import Timeline from "./components/Timeline.svelte";

  let filters = $derived(
    ActivityQuerySchema.pick({ actor: true, group: true })
      .catch({})
      .parse({
        actor: page.url.searchParams.get("actor") ?? undefined,
        group: page.url.searchParams.get("group") ?? undefined,
      }),
  );
</script>

<div>
  <h6 class="h6 font-normal">Activity</h6>
  <p class="text-xs opacity-60">
    Every change made to the instance over the last 90 days, by the members, the CI and HallMaster.
  </p>
</div>

<svelte:boundary>
  <Filters {...filters} />

  {#snippet pending()}
    <div class="h-16 placeholder animate-pulse"></div>
  {/snippet}
</svelte:boundary>

{#key `${filters.actor}:${filters.group}`}
  <svelte:boundary>
    <Timeline {filters} />

    {#snippet pending()}
      <div class="flex flex-col gap-2">
        <div class="placeholder w-24 animate-pulse"></div>
        {#each { length: 4 }}
          <div class="h-12 placeholder animate-pulse"></div>
        {/each}
      </div>
    {/snippet}

    {#snippet failed(error, reset)}
      <BoundaryFailed {error} {reset} />
    {/snippet}
  </svelte:boundary>
{/key}
