<script lang="ts">
  import { getEnvironment } from "#lib/remotes/bot.remote.ts";

  const { variables } = await getEnvironment();
</script>

{#if variables.length === 0}
  <p class="text-sm text-surface-700-300">No variables yet</p>
{:else}
  <ul class="flex flex-wrap gap-2" aria-label="Environment variables">
    {#each variables as { key } (key)}
      <li class="badge preset-tonal font-mono">{key}</li>
    {/each}
  </ul>
  <p class="mt-3 text-xs text-surface-700-300">Only admins can see the values</p>
{/if}
