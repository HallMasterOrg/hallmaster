<script lang="ts">
  import type { RemoteFormFields } from "$app/server";
  import type { EnvironmentVariables } from "@hallmaster/backend/schemas";
  import { EyeIcon, EyeOffIcon, FileUpIcon, PlusIcon, TrashIcon } from "@lucide/svelte";
  import type { Snippet } from "svelte";
  import type { Attachment } from "svelte/attachments";
  import { slide } from "svelte/transition";

  import parseDotenv from "#lib/utils/parseDotenv.ts";
  import toaster from "#lib/utils/toaster.ts";

  interface Props {
    fields: RemoteFormFields<EnvironmentVariables | undefined>;
    validate: () => Promise<void>;
    actions?: Snippet;
  }

  let { fields, validate, actions }: Props = $props();

  const current = () => (fields.value() ?? []) as EnvironmentVariables;

  let ids = $state<string[]>(current().map(() => crypto.randomUUID()));
  let shown = $state(false);
  let focused: string | undefined;
  let file: HTMLInputElement;

  export function load(variables: EnvironmentVariables) {
    const previous = current();

    ids = variables.map(
      ({ key }) =>
        ids[previous.findIndex((variable) => variable.key === key)] ?? crypto.randomUUID(),
    );
    fields.set(variables);
  }

  const focus: Attachment<HTMLInputElement> = (input) => {
    if (input.dataset.row === focused) input.focus();
  };

  function add() {
    focused = crypto.randomUUID();
    ids.push(focused);
    fields.set([...current(), { key: "", value: "" }]);
  }

  function remove(index: number) {
    ids.splice(index, 1);
    fields.set(current().toSpliced(index, 1));
  }

  function merge(imported: EnvironmentVariables) {
    if (imported.length === 0) {
      toaster.warning({ title: "No variable found", description: "Use one KEY=value per line" });
      return;
    }

    const kept = current().filter(({ key, value }) => key !== "" || value !== "");
    const merged = [
      ...kept.map((variable) => imported.find(({ key }) => key === variable.key) ?? variable),
      ...imported.filter(({ key }) => !kept.some((variable) => variable.key === key)),
    ];

    load(merged);
    void validate();
    toaster.info({
      title: `${imported.length} variable${imported.length === 1 ? "" : "s"} added`,
      description: "Save to keep them",
    });
  }

  function paste(event: ClipboardEvent) {
    const text = event.clipboardData?.getData("text") ?? "";
    if (!text.includes("=")) return;

    event.preventDefault();
    merge(parseDotenv(text));
  }

  async function importFile(input: HTMLInputElement) {
    const [selected] = input.files ?? [];
    input.value = "";
    if (selected !== undefined) merge(parseDotenv(await selected.text()));
  }
</script>

{#if ids.length === 0}
  <p class="text-sm text-surface-700-300">No variables yet</p>
{:else}
  <ul class="flex flex-col gap-2" aria-label="Environment variables">
    {#each ids as id, index (id)}
      {@const variable = fields[index]}
      {@const key = variable.key.value() || "the new variable"}
      {@const [issue] = variable.allIssues() ?? []}

      <li class="flex flex-col gap-1" in:slide={{ duration: 150 }}>
        <div class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2">
          <input
            {...variable.key.as("text")}
            class={["input font-mono text-sm", issue && "border-error-500"]}
            placeholder="NAME"
            aria-label="Name"
            autocomplete="off"
            spellcheck="false"
            data-row={id}
            onpaste={paste}
            {@attach focus}
          />
          <input
            {...variable.value.as(shown ? "text" : "password")}
            class="input font-mono text-sm"
            placeholder="value"
            aria-label={`Value of ${key}`}
            autocomplete="off"
            spellcheck="false"
          />
          <button
            type="button"
            class="btn-icon btn-icon-sm hover:preset-tonal-error"
            aria-label={`Remove ${key}`}
            onclick={() => remove(index)}
          >
            <TrashIcon />
          </button>
        </div>

        {#if issue}
          <p class="ml-1 text-xs text-error-500" role="alert">{issue.message}</p>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<footer class="flex flex-wrap items-center gap-2">
  <button type="button" class="btn preset-tonal btn-sm" onclick={add}>
    <PlusIcon /> Add variable
  </button>

  <button
    type="button"
    class="btn preset-tonal btn-sm"
    title="You can also paste a .env into a name field"
    onclick={() => file.click()}
  >
    <FileUpIcon /> Import .env
  </button>
  <input
    bind:this={file}
    type="file"
    class="hidden"
    aria-label="Import a .env file"
    onchange={(event) => importFile(event.currentTarget)}
  />

  {#if ids.length > 0}
    <button
      type="button"
      class="btn-icon btn-icon-sm hover:preset-tonal"
      aria-label={shown ? "Hide values" : "Show values"}
      aria-pressed={shown}
      onclick={() => (shown = !shown)}
    >
      {#if shown}
        <EyeOffIcon />
      {:else}
        <EyeIcon />
      {/if}
    </button>
  {/if}

  {@render actions?.()}
</footer>
