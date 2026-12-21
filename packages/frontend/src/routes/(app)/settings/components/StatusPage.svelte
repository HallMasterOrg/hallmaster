<script lang="ts">
  import { page } from "$app/state";
  import { UpdateStatusPageSchema } from "@hallmaster/backend/schemas";
  import { CopyIcon, ExternalLinkIcon } from "@lucide/svelte";
  import { Switch } from "@skeletonlabs/skeleton-svelte";
  import { untrack } from "svelte";

  import LabeledInput from "#lib/components/LabeledInput.svelte";
  import { getStatusPageSettings, updateStatusPage } from "#lib/remotes/status.remote.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  type Props = { editable: boolean };

  let { editable }: Props = $props();

  const settings = getStatusPageSettings();
  const saved = $derived(await settings);
  const form = updateStatusPage.preflight(UpdateStatusPageSchema);
  const { fields } = form;
  const url = $derived(new URL("/status", page.url.origin).href);

  fields.set(
    untrack(() => ({
      enabled: saved.enabled,
      name: saved.name ?? "",
      description: saved.description ?? "",
    })),
  );

  let enabled = $derived(fields.enabled.value() ?? false);

  function copy() {
    navigator.clipboard.writeText(url).then(
      () => toaster.create({ type: "success", title: "Copied the status page URL" }),
      () => toaster.create({ type: "error", title: "Could not copy, select the URL instead" }),
    );
  }
</script>

<form
  {...form.enhance(async ({ submit }) => {
    try {
      if (!(await submit())) return;

      toaster.success({
        title: settings.current?.enabled ? "Status page is online" : "Status page is offline",
      });
    } catch (error) {
      toaster.error(toastError(error));
    }
  })}
  class="flex flex-col gap-3"
  oninput={() => form.validate({ preflightOnly: true })}
>
  <Switch
    checked={enabled}
    disabled={!editable}
    onCheckedChange={({ checked }) => fields.enabled.set(checked)}
  >
    <Switch.Control>
      <Switch.Thumb />
    </Switch.Control>
    <Switch.Label class="text-sm">Public status page</Switch.Label>
    <Switch.HiddenInput />
  </Switch>
  <input {...fields.enabled.as("hidden", enabled)} />

  <fieldset class="grid gap-2 sm:grid-cols-2" disabled={!editable}>
    <LabeledInput
      label="Title"
      placeholder="Discord name"
      {...fields.name.as("text")}
      issues={fields.name.issues()}
    />
    <LabeledInput
      label="Description"
      placeholder="Optional"
      {...fields.description.as("text")}
      issues={fields.description.issues()}
    />
  </fieldset>

  <div class="input flex items-center gap-1 overflow-hidden">
    <input class="grow font-mono text-sm" aria-label="Status page URL" readonly value={url} />
    <button
      type="button"
      class="btn-icon btn-icon-sm hover:preset-tonal"
      aria-label="Copy the status page URL"
      onclick={copy}
    >
      <CopyIcon />
    </button>
    {#if saved.enabled}
      <a
        class="btn-icon btn-icon-sm hover:preset-tonal"
        href={url}
        target="_blank"
        rel="noreferrer"
        aria-label="Open the status page"
      >
        <ExternalLinkIcon />
      </a>
    {/if}
  </div>

  <div class="flex items-start justify-between gap-4">
    <p class="text-xs text-surface-700-300">
      Link it from your bot's website or support server. It shows the clusters, their uptime and the
      incidents, never your settings or logs.
    </p>
    {#if editable}
      <button
        class="btn shrink-0 preset-filled-primary-500 btn-sm"
        aria-label="Save the status page"
        disabled={!!updateStatusPage.pending}
      >
        Save
      </button>
    {/if}
  </div>
</form>
