<script lang="ts">
  import { onMount } from "svelte";

  import BoundaryFailed from "#lib/components/BoundaryFailed.svelte";
  import { getAlerts } from "#lib/remotes/alerts.remote.ts";

  import AlertRow from "./components/AlertRow.svelte";

  const alerts = getAlerts();
  let now = $state(Date.now());

  onMount(() => {
    const interval = setInterval(() => {
      now = Date.now();
      void alerts.refresh();
    }, 5_000);

    return () => clearInterval(interval);
  });
</script>

<svelte:boundary>
  <section class="flex flex-col gap-2" aria-labelledby="active-alerts">
    <h6 id="active-alerts" class="h6">Active</h6>
    <ul class="flex flex-col gap-2">
      {#each (await alerts).filter(({ resolvedAt }) => resolvedAt === null) as alert (alert.id)}
        <AlertRow {alert} {now} />
      {:else}
        <li
          class="card border border-dashed border-surface-300-700 p-4 text-center text-sm text-surface-700-300"
        >
          Everything is fine
        </li>
      {/each}
    </ul>
  </section>

  <section class="flex flex-col gap-2" aria-labelledby="alerts-history">
    <h6 id="alerts-history" class="h6">History</h6>
    <ul class="flex flex-col gap-2">
      {#each (await alerts).filter(({ resolvedAt }) => resolvedAt !== null) as alert (alert.id)}
        <AlertRow {alert} {now} />
      {:else}
        <li
          class="card border border-dashed border-surface-300-700 p-4 text-center text-sm text-surface-700-300"
        >
          No alert yet
        </li>
      {/each}
    </ul>
  </section>

  {#snippet pending()}
    {#each { length: 4 }}
      <div class="h-12 placeholder animate-pulse"></div>
    {/each}
  {/snippet}

  {#snippet failed(error, reset)}
    <BoundaryFailed {error} {reset} />
  {/snippet}
</svelte:boundary>
