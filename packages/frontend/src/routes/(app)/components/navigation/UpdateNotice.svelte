<script lang="ts">
  import { ArrowUpRightIcon } from "@lucide/svelte";

  import { getUser } from "#lib/remotes/auth.remote.ts";
  import { getUpdate } from "#lib/remotes/update.remote.ts";
  import canEdit from "#lib/utils/canEdit.ts";
</script>

<svelte:boundary>
  {const update = await getUpdate()}

  {#if update.available && canEdit(await getUser())}
    <a
      href={update.available.url}
      target="_blank"
      rel="noreferrer"
      class="mb-4 flex items-center justify-between gap-2 card border border-surface-200-800 px-3 py-2 hover:preset-tonal"
    >
      <span class="flex flex-col">
        <span class="text-sm font-bold">HallMaster {update.available.version}</span>
        <span class="text-xs opacity-60">See what's new</span>
      </span>
      <ArrowUpRightIcon class="size-elem-sm shrink-0" />
    </a>
  {/if}

  {#snippet pending()}{/snippet}

  {#snippet failed()}{/snippet}
</svelte:boundary>
