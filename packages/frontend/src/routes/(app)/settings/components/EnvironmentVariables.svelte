<script lang="ts">
  import { EnvironmentSchema, type EnvironmentVariables } from "@hallmaster/backend/schemas";
  import { fade } from "svelte/transition";

  import EnvironmentEditor from "#lib/components/EnvironmentEditor.svelte";
  import { getEnvironment, updateEnvironment } from "#lib/remotes/bot.remote.ts";
  import revealEnvironment from "#lib/utils/revealEnvironment.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  const environment = getEnvironment();
  const form = updateEnvironment.preflight(EnvironmentSchema.partial());
  const fields = form.fields.variables;

  fields.set(revealEnvironment(await environment));

  let editor: EnvironmentEditor;

  const serialize = (variables: EnvironmentVariables) =>
    JSON.stringify(
      variables.map(({ key, value }) => [key, value]).sort(([a], [b]) => a.localeCompare(b)),
    );

  let saved = $derived(serialize(revealEnvironment(await environment)));
  let changed = $derived(serialize((fields.value() ?? []) as EnvironmentVariables) !== saved);
</script>

<form
  {...form.enhance(({ submit }) => {
    toaster.promise(submit(), {
      loading: { title: "Saving environment.." },
      success: {
        title: "Environment saved",
        description: "Redeploy the clusters to apply it",
      },
      error: toastError,
    });
  })}
  class="flex flex-col gap-3"
  aria-label="Environment"
  oninput={() => form.validate({ preflightOnly: true })}
>
  <EnvironmentEditor
    bind:this={editor}
    {fields}
    validate={() => form.validate({ all: true, preflightOnly: true })}
  >
    {#snippet actions()}
      {#if changed}
        <div class="ml-auto flex gap-2" transition:fade={{ duration: 150 }}>
          <button
            type="button"
            class="btn btn-sm hover:underline"
            onclick={async () => editor.load(revealEnvironment(await environment))}
          >
            Reset
          </button>
          <button class="btn preset-filled-primary-500 btn-sm" disabled={!!form.pending}>
            Save
          </button>
        </div>
      {/if}
    {/snippet}
  </EnvironmentEditor>
</form>
