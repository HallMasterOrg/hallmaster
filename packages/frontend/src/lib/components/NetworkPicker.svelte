<script lang="ts">
  import type { RemoteFormFields } from "$app/server";
  import type { ClusterNetworksView } from "@hallmaster/backend/schemas";
  import { TriangleAlertIcon } from "@lucide/svelte";

  interface Props {
    field: RemoteFormFields<string[] | undefined>;
    saved: string[];
    available: ClusterNetworksView["available"];
    editable?: boolean;
  }

  let { field, saved, available, editable = true }: Props = $props();

  let missing = $derived(
    saved.filter((name) => !available.some((network) => network.name === name)),
  );
  let options = $derived([
    ...missing.map((name) => ({ name, internal: false, missing: true })),
    ...available.map((network) => ({ ...network, missing: false })),
  ]);
</script>

{#if options.length === 0}
  <p class="text-sm text-surface-700-300">No other Docker network on this host</p>
{:else}
  <fieldset class="flex flex-col gap-2" disabled={!editable}>
    {#each options as { name, internal, missing } (name)}
      <label class="flex w-fit items-center gap-2 text-sm">
        <input class="checkbox" {...field.as("checkbox", name)} />
        <span class="font-mono">{name}</span>
        {#if missing}
          <span class="flex items-center gap-1 text-xs text-warning-600-400">
            <TriangleAlertIcon class="size-elem-sm" />
            missing, blocks deployments
          </span>
        {:else if internal}
          <span class="text-xs text-surface-700-300">internal</span>
        {/if}
      </label>
    {/each}
  </fieldset>
{/if}

<p class="text-xs text-surface-700-300">
  Lets the bot reach a database running in Docker, by its container name. The clusters keep their
  access to Discord.
</p>
