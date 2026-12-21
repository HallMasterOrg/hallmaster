<script lang="ts">
  import type { Healthcheck } from "@hallmaster/backend/schemas";
  import { CircleCheckIcon, TriangleAlertIcon } from "@lucide/svelte";
  import { fade } from "svelte/transition";

  import LabeledInput from "#lib/components/LabeledInput.svelte";
  import { getHealthcheck, updateHealthcheck } from "#lib/remotes/bot.remote.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  type Props = { editable: boolean };

  let { editable }: Props = $props();

  const healthcheck = getHealthcheck();
  const { fields } = updateHealthcheck;

  const load = (saved: Healthcheck) =>
    fields.set({
      command: saved.command ?? "",
      startPeriodSeconds: saved.startPeriodSeconds,
      readyDelaySeconds: saved.readyDelaySeconds ?? undefined,
      readyTimeoutSeconds: saved.readyTimeoutSeconds ?? undefined,
    });

  load(await healthcheck);

  let saved = $derived(await healthcheck);
  let command = $derived(fields.command.value()?.trim() ?? "");
  let custom = $derived(editable ? command !== "" : saved.source === "COMMAND");
  let fromImage = $derived(editable ? !!saved.imageHealthcheck : saved.source === "IMAGE");
  let changed = $derived(
    command !== (saved.command ?? "") ||
      fields.startPeriodSeconds.value() !== saved.startPeriodSeconds ||
      (fields.readyDelaySeconds.value() ?? null) !== saved.readyDelaySeconds ||
      (fields.readyTimeoutSeconds.value() ?? null) !== saved.readyTimeoutSeconds,
  );

  const containerChange = ({ command, startPeriodSeconds }: Healthcheck) =>
    JSON.stringify([command, command && startPeriodSeconds]);
</script>

{#snippet code(text: string)}
  <code class="rounded-sm bg-surface-200-800 px-1 py-0.5 font-mono text-[0.7rem] break-all">
    {text}
  </code>
{/snippet}

{#snippet seconds()}
  <span class="pr-2 text-sm text-surface-700-300">s</span>
{/snippet}

<form
  {...updateHealthcheck.enhance(async ({ submit }) => {
    const before = containerChange(await healthcheck);
    try {
      await submit();
    } catch (error) {
      toaster.create({ type: "error", ...toastError(error) });
      return;
    }

    toaster.create({
      type: "success",
      title: "Healthcheck saved",
      description:
        containerChange(await healthcheck) !== before
          ? "Redeploy the clusters to apply it"
          : "Used by the next deployment",
    });
  })}
  class="flex flex-col gap-3"
  aria-label="Healthcheck"
>
  <fieldset class="contents" disabled={!editable}>
    <div class="flex flex-col gap-1">
      {#if editable}
        <LabeledInput
          label="Healthcheck command"
          class="font-mono text-sm"
          placeholder={saved.imageHealthcheck ?? "test -f /tmp/healthy"}
          autocomplete="off"
          spellcheck="false"
          {...fields.command.as("text")}
          issues={fields.command.issues()}
        />
      {/if}

      {#if custom && editable}
        <p class="ml-1 text-xs text-surface-700-300">
          Runs with sh in each cluster{saved.imageHealthcheck ? ", instead of the image's" : ""}
        </p>
      {:else if custom}
        <span class="badge w-fit preset-tonal font-mono">Custom command</span>
        <p class="mt-2 text-xs text-surface-700-300">Only admins can see the command</p>
      {:else if fromImage}
        <p class="ml-1 flex items-center gap-1.5 text-xs text-surface-700-300">
          <CircleCheckIcon class="size-elem-sm text-success-600-400" />
          Using the image's HEALTHCHECK{editable ? "" : ", only admins can see it"}
        </p>
      {:else}
        <p class="ml-1 flex items-start gap-1.5 text-xs text-surface-700-300">
          <TriangleAlertIcon class="mt-0.5 size-elem-sm shrink-0 text-warning-600-400" />
          <span class="min-w-0">
            The image has no HEALTHCHECK, so a bot that never reaches Discord still counts as ready.
            For a Node bot, write {@render code("/tmp/healthy")} in its {@render code("ready")} handler
            and use {@render code("test -f /tmp/healthy")}.
          </span>
        </p>
      {/if}
    </div>

    <div class="grid gap-2 sm:grid-cols-2">
      <div hidden={!custom}>
        <LabeledInput
          label="Grace period"
          title="Time a cluster gets to connect before failed checks count"
          min="0"
          required
          {...fields.startPeriodSeconds.as("number")}
          issues={fields.startPeriodSeconds.issues()}
          suffix={seconds}
        />
      </div>
      <div hidden={custom || fromImage}>
        <LabeledInput
          label="Ready after"
          title="Without a healthcheck, how long a cluster must keep running to count as ready"
          placeholder={String(saved.defaults.readyDelaySeconds)}
          min="0"
          {...fields.readyDelaySeconds.as("number")}
          issues={fields.readyDelaySeconds.issues()}
          suffix={seconds}
        />
      </div>
      <LabeledInput
        label="Give up after"
        title="How long a deployment waits for a cluster to be ready"
        placeholder={String(saved.defaults.readyTimeoutSeconds)}
        min="10"
        {...fields.readyTimeoutSeconds.as("number")}
        issues={fields.readyTimeoutSeconds.issues()}
        suffix={seconds}
      />
    </div>
  </fieldset>

  {#if editable && changed}
    <footer class="flex justify-end gap-2" transition:fade={{ duration: 150 }}>
      <button type="button" class="btn btn-sm hover:underline" onclick={() => load(saved)}>
        Reset
      </button>
      <button
        class="btn preset-filled-primary-500 btn-sm"
        aria-label="Save the healthcheck"
        disabled={!!updateHealthcheck.pending}
      >
        Save
      </button>
    </footer>
  {/if}
</form>
