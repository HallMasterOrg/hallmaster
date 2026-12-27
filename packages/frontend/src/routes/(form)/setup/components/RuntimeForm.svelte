<script lang="ts">
  import { ClusterNetworksSchema, EnvironmentSchema } from "@hallmaster/backend/schemas";
  import { ChevronRightIcon, LoaderCircleIcon, NetworkIcon } from "@lucide/svelte";

  import EnvironmentEditor from "#lib/components/EnvironmentEditor.svelte";
  import NetworkPicker from "#lib/components/NetworkPicker.svelte";
  import { getEnvironment, getNetworks, setupRuntime } from "#lib/remotes/bot.remote.ts";
  import revealEnvironment from "#lib/utils/revealEnvironment.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  const [environment, { networks, available }] = await Promise.all([
    getEnvironment(),
    getNetworks(),
  ]);

  const form = setupRuntime.preflight(
    EnvironmentSchema.extend(ClusterNetworksSchema.shape).partial(),
  );
  form.fields.set({ variables: revealEnvironment(environment), networks });
</script>

<form
  {...form.enhance(async ({ submit }) => {
    await submit().catch((error) => toaster.error(toastError(error)));
  })}
  class="flex flex-col gap-4"
  aria-label="Runtime"
  oninput={() => form.validate({ preflightOnly: true })}
>
  <EnvironmentEditor
    fields={form.fields.variables}
    validate={() => form.validate({ all: true, preflightOnly: true })}
  />

  {#if available.length > 0 || networks.length > 0}
    <details class="rounded-container border border-surface-200-800 p-3" open={networks.length > 0}>
      <summary class="cursor-pointer text-sm">
        <NetworkIcon class="inline size-elem-sm text-surface-700-300" />
        Advanced: Docker networks
      </summary>
      <div class="mt-3 flex flex-col gap-3">
        <NetworkPicker field={form.fields.networks} saved={networks} {available} />
      </div>
    </details>
  {/if}

  <p class="text-xs text-surface-700-300">You can change all of this later in the settings.</p>

  <footer class="flex flex-wrap items-center gap-2">
    <button class="btn grow preset-filled-primary-500 text-sm" disabled={!!form.pending}>
      Save and continue
      {#if form.pending}
        <LoaderCircleIcon class="animate-spin" />
      {:else}
        <ChevronRightIcon />
      {/if}
    </button>
    <a class="btn preset-tonal text-sm max-sm:w-full" href="/layout">Skip for now</a>
  </footer>
</form>
