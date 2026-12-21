<script lang="ts">
  import { RotateCcwIcon, TriangleAlertIcon, WandSparklesIcon } from "@lucide/svelte";

  import { getRecommendedShards } from "#lib/remotes/bot.remote.ts";
  import type { LayoutManager } from "#lib/utils/LayoutManager.svelte.ts";

  interface Props {
    layout?: LayoutManager;
    editable?: boolean;
  }

  let { layout, editable = false }: Props = $props();
</script>

<svelte:boundary>
  {const shards = await getRecommendedShards()}
  {const running = $derived(layout?.savedShards ?? 0)}

  {#if layout && running > 0 && shards > running}
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <p class="flex items-center gap-1.5 text-sm whitespace-nowrap text-warning-700-300">
        <TriangleAlertIcon class="size-elem-base shrink-0" />
        <span>
          Discord recommends
          <span class="font-bold">{shards} shards</span>, the bot runs
          <span class="font-bold">{running}</span>
        </span>
      </p>

      {#if editable}
        <button
          class="btn preset-tonal-warning btn-sm"
          title={`Spread ${shards} shards evenly over the clusters, then review and save`}
          onclick={() => layout.distribute(shards)}
        >
          <WandSparklesIcon />
          <span>Use {shards} shards</span>
        </button>
      {/if}
    </div>
  {:else}
    <p class="text-sm text-surface-700-300">
      Discord recommends
      <span class="font-bold text-surface-950-50">{shards} shard{shards === 1 ? "" : "s"}</span>
      for this bot
    </p>
  {/if}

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
