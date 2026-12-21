<script lang="ts">
  import type { ResourceSuggestion } from "@hallmaster/backend/schemas";
  import { TriangleAlertIcon } from "@lucide/svelte";
  import { fade, slide } from "svelte/transition";

  import LabeledInput from "#lib/components/LabeledInput.svelte";
  import { getResources, updateResources } from "#lib/remotes/bot.remote.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  type Props = { editable: boolean };

  let { editable }: Props = $props();

  const resources = getResources();
  const { fields } = updateResources;

  const load = ({ memoryLimitMb, cpuLimit }: Awaited<typeof resources>) =>
    fields.set({ memoryLimitMb: memoryLimitMb ?? undefined, cpuLimit: cpuLimit ?? undefined });

  load(await resources);

  let saved = $derived(await resources);
  let memoryLimit = $derived(fields.memoryLimitMb.value());
  let cpuLimit = $derived(fields.cpuLimit.value());
  let changed = $derived(
    (memoryLimit ?? null) !== saved.memoryLimitMb || (cpuLimit ?? null) !== saved.cpuLimit,
  );
  let reason = $derived(
    updateResources.result?.find(({ id }) => saved.unsynced.includes(id))?.reason,
  );

  const clusters = (ids: number[]) =>
    `${ids.length === 1 ? "Cluster" : "Clusters"} ${new Intl.ListFormat("en").format(ids.map(String))}`;
  const megabytes = (value: number) => `${value} MB`;
  const cores = (value: number) => `${value} ${value === 1 ? "core" : "cores"}`;

  async function applyAgain(form: HTMLFormElement | null) {
    load(await resources);
    form?.requestSubmit();
  }
</script>

{#snippet megabytesUnit()}
  <span class="pr-2 text-sm text-surface-700-300">MB</span>
{/snippet}

{#snippet coresUnit()}
  <span class="pr-2 text-sm text-surface-700-300">cores</span>
{/snippet}

{#snippet hint(
  suggestion: ResourceSuggestion | null,
  value: number | undefined,
  format: (value: number) => string,
  use: () => void,
)}
  {#if suggestion}
    {@const { clusterId, days, peak, suggested } = suggestion}
    <p
      class={[
        "ml-1 text-xs",
        value !== undefined && value < peak ? "text-warning-600-400" : "text-surface-700-300",
      ]}
      title={`Highest use of a cluster (cluster ${clusterId}) over the last ${days} days`}
    >
      Peak {format(peak)}{value !== undefined && value < peak ? ", it won't fit" : ""}
      {#if editable && value !== suggested}
        ·
        <button type="button" class="anchor" onclick={use}>use {format(suggested)}</button>
      {/if}
    </p>
  {/if}
{/snippet}

<form
  {...updateResources.enhance(async ({ submit }) => {
    try {
      await submit();
    } catch (error) {
      toaster.create({ type: "error", ...toastError(error) });
      return;
    }

    const failed = updateResources.result ?? [];
    toaster.create(
      failed.length === 0
        ? { type: "success", title: "Limits applied", description: "Every cluster has them now" }
        : {
            type: "warning",
            title: `Limits saved, not applied to ${clusters(failed.map(({ id }) => id)).toLowerCase()}`,
            description: failed[0].reason,
          },
    );
  })}
  class="flex flex-col gap-3"
  aria-label="Resources"
>
  <fieldset class="grid gap-x-2 gap-y-3 sm:grid-cols-2" disabled={!editable}>
    <div class="flex flex-col gap-1">
      <LabeledInput
        label="Memory limit"
        placeholder="No limit"
        min="64"
        step="1"
        {...fields.memoryLimitMb.as("number")}
        issues={fields.memoryLimitMb.issues()}
        suffix={megabytesUnit}
      />
      {@render hint(saved.suggestions.memoryMb, memoryLimit, megabytes, () =>
        fields.memoryLimitMb.set(saved.suggestions.memoryMb?.suggested),
      )}
    </div>

    <div class="flex flex-col gap-1">
      <LabeledInput
        label="CPU limit"
        placeholder="No limit"
        min="0.1"
        step="0.01"
        {...fields.cpuLimit.as("number")}
        issues={fields.cpuLimit.issues()}
        suffix={coresUnit}
      />
      {@render hint(saved.suggestions.cpu, cpuLimit, cores, () =>
        fields.cpuLimit.set(saved.suggestions.cpu?.suggested),
      )}
    </div>
  </fieldset>

  {#if saved.unsynced.length > 0}
    <p class="flex items-start gap-1.5 text-xs text-warning-600-400" role="alert" transition:slide>
      <TriangleAlertIcon class="mt-0.5 size-elem-sm shrink-0" />
      <span>
        {clusters(saved.unsynced)}
        {saved.unsynced.length === 1 ? "doesn't" : "don't"} have these limits yet{reason
          ? ` (${reason})`
          : ""}.
        {#if editable}
          <button
            type="button"
            class="anchor"
            onclick={(event) => applyAgain(event.currentTarget.form)}
          >
            Apply again
          </button>
        {/if}
      </span>
    </p>
  {/if}

  {#if editable && changed}
    <footer class="flex justify-end gap-2" transition:fade={{ duration: 150 }}>
      <button type="button" class="btn btn-sm hover:underline" onclick={() => load(saved)}>
        Reset
      </button>
      <button
        class="btn preset-filled-primary-500 btn-sm"
        aria-label="Save the limits"
        disabled={!!updateResources.pending}
      >
        Save
      </button>
    </footer>
  {/if}
</form>
