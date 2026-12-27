<script lang="ts">
  import { fade } from "svelte/transition";

  import NetworkPicker from "#lib/components/NetworkPicker.svelte";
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
  <NetworkPicker field={fields.networks} {saved} {available} {editable} />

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
