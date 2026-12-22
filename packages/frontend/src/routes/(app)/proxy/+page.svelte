<script lang="ts">
  import BoundaryFailed from "#lib/components/BoundaryFailed.svelte";

  import Stats from "./components/Stats.svelte";
</script>

<svelte:boundary>
  <Stats />

  {#snippet pending()}
    <div class="h-5 placeholder w-40 animate-pulse"></div>
    <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
      {#each { length: 4 }, index (index)}
        <div class="h-20 placeholder animate-pulse"></div>
      {/each}
    </div>
  {/snippet}

  {#snippet failed(error, reset)}
    <BoundaryFailed {error} {reset} />
  {/snippet}
</svelte:boundary>
