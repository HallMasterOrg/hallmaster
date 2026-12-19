<script lang="ts">
  import { RotateCcwIcon } from "@lucide/svelte";

  import { getRecommendedShards } from "#lib/remotes/bot.remote.ts";
</script>

<svelte:boundary>
  {const shards = await getRecommendedShards()}

  <p class="text-sm text-surface-700-300">
    Discord recommends
    <span class="font-bold text-surface-950-50">{shards} shard{shards === 1 ? "" : "s"}</span>
    for this bot
  </p>

  {#snippet pending()}
    <span class="block h-5 placeholder w-64 animate-pulse"></span>
  {/snippet}

  {#snippet failed(_, reset)}
    <p class="flex items-center gap-1 text-sm text-surface-700-300">
      Couldn't get the shards recommended by Discord
      <button
        class="btn-icon btn-icon-sm hover:preset-tonal"
        aria-label="Retry"
        onclick={() => reset()}
      >
        <RotateCcwIcon />
      </button>
    </p>
  {/snippet}
</svelte:boundary>
