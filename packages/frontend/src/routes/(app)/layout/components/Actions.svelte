<script lang="ts">
  import { SaveIcon } from "@lucide/svelte";

  import ConfirmButton from "#lib/components/ConfirmButton.svelte";
  import { updateBotLayout } from "#lib/remotes/bot.remote.ts";
  import type { LayoutManager } from "#lib/utils/LayoutManager.svelte.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  interface Props {
    layout?: LayoutManager;
  }

  let { layout }: Props = $props();

  let changed = $derived(layout?.clusters.some(({ state }) => state !== "unchanged") ?? false);
</script>

<div class="flex items-center gap-1">
  <ConfirmButton
    icon={{ icon: SaveIcon, strokeWidth: 1.5 }}
    label="Save changes"
    class="preset-filled-primary-500 btn-sm"
    disabled={!changed || !!updateBotLayout.pending}
    onclick={() => {
      toaster.promise(updateBotLayout(layout!.export()), {
        loading: { title: "Updating layout.." },
        success: {
          title: "Successfully applied layout",
          description: "The clusters start one by one, each once the previous one is ready",
        },
        error: toastError,
      });
    }}
  />

  <button
    class="btn btn-sm not-disabled:hover:underline"
    onclick={() => layout?.reset()}
    disabled={!changed}
  >
    <span>Reset</span>
  </button>
</div>
