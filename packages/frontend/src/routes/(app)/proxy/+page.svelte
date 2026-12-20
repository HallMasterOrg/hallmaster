<script lang="ts">
  import { ActivityIcon, PlugIcon, WaypointsIcon } from "@lucide/svelte";

  import BoundaryFailed from "#lib/components/BoundaryFailed.svelte";
  import Section from "#lib/components/Section.svelte";

  import Settings from "./components/Settings.svelte";
  import Stats from "./components/Stats.svelte";
  import Usage from "./components/Usage.svelte";
</script>

<Section title="Proxy" icon={WaypointsIcon} hint="Rate limits shared by every cluster">
  <svelte:boundary>
    <Settings />

    {#snippet pending()}
      <div class="h-24 placeholder animate-pulse"></div>
    {/snippet}

    {#snippet failed(error, reset)}
      <BoundaryFailed {error} {reset} />
    {/snippet}
  </svelte:boundary>
</Section>

<Section title="Bot code" icon={PlugIcon} hint="Point the REST client at the proxy">
  <svelte:boundary>
    <Usage />

    {#snippet pending()}
      <div class="h-24 placeholder animate-pulse"></div>
    {/snippet}

    {#snippet failed(error, reset)}
      <BoundaryFailed {error} {reset} />
    {/snippet}
  </svelte:boundary>
</Section>

<section class="flex flex-col gap-4 border-t border-surface-200-800 py-5">
  <h3 class="flex items-center gap-1.5 text-sm font-bold">
    <ActivityIcon class="size-elem-sm text-surface-700-300" />
    Activity
  </h3>

  <svelte:boundary>
    <Stats />

    {#snippet pending()}
      <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
        {#each { length: 8 }, index (index)}
          <div class="h-20 placeholder animate-pulse"></div>
        {/each}
      </div>
    {/snippet}

    {#snippet failed(error, reset)}
      <BoundaryFailed {error} {reset} />
    {/snippet}
  </svelte:boundary>
</section>
