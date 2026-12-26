<script lang="ts">
  import { TriangleAlertIcon } from "@lucide/svelte";
  import { fade } from "svelte/transition";

  import { getNetworks, updateNetworks } from "#lib/remotes/bot.remote.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  type Props = { editable: boolean };

  let { editable }: Props = $props();

  const view = getNetworks();
  const { fields } = updateNetworks;

  const load = (networks: string[]) => fields.set({ networks });

  load((await view).networks);

  let { networks: saved, available } = $derived(await view);
  let selected = $derived((fields.networks.value() ?? []).filter((name) => name !== undefined));
  let missing = $derived(
    saved.filter((name) => !available.some((network) => network.name === name)),
  );
  let options = $derived([
    ...missing.map((name) => ({ name, internal: false, missing: true })),
    ...available.map((network) => ({ ...network, missing: false })),
  ]);
  let changed = $derived(
    selected.length !== saved.length || selected.some((name) => !saved.includes(name)),
  );
</script>

<form
  {...updateNetworks.enhance(({ submit }) => {
    toaster.promise(submit(), {
      loading: { title: "Saving the networks.." },
      success: { title: "Networks saved", description: "Redeploy the clusters to apply it" },
      error: toastError,
    });
  })}
  class="flex flex-col gap-3"
  aria-label="Networks"
>
  {#if options.length === 0}
    <p class="text-sm text-surface-700-300">No other Docker network on this host</p>
  {:else}
    <fieldset class="flex flex-col gap-2" disabled={!editable}>
      {#each options as { name, internal, missing } (name)}
        <label class="flex w-fit items-center gap-2 text-sm">
          <input class="checkbox" {...fields.networks.as("checkbox", name)} />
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

  {#if editable && changed}
    <footer class="flex justify-end gap-2" transition:fade={{ duration: 150 }}>
      <button type="button" class="btn btn-sm hover:underline" onclick={() => load(saved)}>
        Reset
      </button>
      <button
        class="btn preset-filled-primary-500 btn-sm"
        aria-label="Save the networks"
        disabled={!!updateNetworks.pending}
      >
        Save
      </button>
    </footer>
  {/if}
</form>
