<script lang="ts">
  import { CircleCheckIcon, CircleOffIcon, CopyIcon, RefreshCwIcon } from "@lucide/svelte";
  import { slide } from "svelte/transition";

  import ConfirmButton from "#lib/components/ConfirmButton.svelte";
  import { generateWebhookToken, getWebhook } from "#lib/remotes/bot.remote.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  const webhook = getWebhook();

  let { enabled } = $derived(await webhook);
  let token = $state<string>();

  function generate() {
    toaster.promise(generateWebhookToken(), {
      loading: { title: "Generating webhook token.." },
      success: (generated) => {
        token = generated;
        return { title: "Generated a new webhook token", description: "Copy it now" };
      },
      error: toastError,
    });
  }

  function copy(value: string) {
    navigator.clipboard.writeText(value).then(
      () => toaster.create({ type: "success", title: "Copied webhook token" }),
      () => toaster.create({ type: "error", title: "Could not copy, select the token instead" }),
    );
  }
</script>

<div class="flex flex-wrap items-center justify-between gap-2">
  {#if enabled}
    <p class="flex items-center gap-1.5 text-sm">
      <CircleCheckIcon class="size-elem-sm text-success-600-400" />
      On, your CI can deploy with its token
    </p>

    <ConfirmButton
      label="Regenerate"
      icon={{ icon: RefreshCwIcon }}
      aria-label="Regenerate webhook token"
      title="The previous token stops working right away"
      class="preset-tonal btn-sm"
      disabled={!!generateWebhookToken.pending}
      onclick={generate}
    />
  {:else}
    <p class="flex items-center gap-1.5 text-sm text-surface-700-300">
      <CircleOffIcon class="size-elem-sm" />
      Off, no token yet
    </p>

    <button
      type="button"
      class="btn preset-filled-primary-500 btn-sm"
      disabled={!!generateWebhookToken.pending}
      onclick={generate}
    >
      Generate a token
    </button>
  {/if}
</div>

{#if token}
  <div class="flex flex-col gap-1" transition:slide={{ duration: 150 }}>
    <div class="input flex items-center gap-1 overflow-hidden">
      <input
        class="grow font-mono text-sm"
        aria-label="Deploy webhook token"
        readonly
        value={token}
      />
      <button
        type="button"
        class="btn-icon btn-icon-sm hover:preset-tonal"
        aria-label="Copy webhook token"
        onclick={() => copy(token!)}
      >
        <CopyIcon />
      </button>
    </div>
    <p class="text-xs text-warning-600-400">Copy it now, it won't be shown again.</p>
  </div>
{/if}

<div class="flex flex-col gap-1.5">
  <p class="text-xs text-surface-700-300">
    After pushing a new tag, your CI calls this to redeploy every cluster on it.
    <a
      class="anchor"
      href="https://github.com/hallmasterorg/hallmaster#deploy-from-your-ci"
      target="_blank"
      rel="noreferrer"
    >
      See an example
    </a>
  </p>
  <dl class="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-xs">
    <dt class="text-surface-700-300">Endpoint</dt>
    <dd><code class="code">POST /api/webhooks/deploy</code></dd>
    <dt class="text-surface-700-300">Auth</dt>
    <dd><code class="code">Bearer &lt;token&gt;</code></dd>
    <dt class="text-surface-700-300">Body</dt>
    <dd><code class="code">{`{"tag": "<tag>"}`}</code></dd>
  </dl>
</div>
