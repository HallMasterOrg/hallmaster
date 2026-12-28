<script lang="ts">
  import type { Alert } from "@hallmaster/backend/schemas";
  import { BellRingIcon, ChevronDownIcon, CircleCheckIcon } from "@lucide/svelte";

  import BoundaryFailed from "#lib/components/BoundaryFailed.svelte";
  import { getAlertLogs } from "#lib/remotes/alerts.remote.ts";
  import alertLabels from "#lib/utils/alertLabels.ts";
  import formatDuration from "#lib/utils/formatDuration.ts";

  type Props = { alert: Alert; now: number };

  let { alert, now }: Props = $props();

  const logsId = $props.id();
  let open = $state(false);

  function scrollToEnd(node: HTMLElement) {
    node.scrollTop = node.scrollHeight;
  }

  const startedAt = $derived(Date.parse(alert.startedAt));
  const resolvedAt = $derived(alert.resolvedAt === null ? undefined : Date.parse(alert.resolvedAt));
</script>

<li
  class="flex flex-wrap items-center gap-x-3 gap-y-1 card border border-surface-200-800 preset-filled-surface-100-900 px-4 py-2"
>
  <span
    class={[
      "badge font-bold",
      resolvedAt !== undefined
        ? "preset-tonal-surface"
        : alert.kind === "MORE_SHARDS_RECOMMENDED"
          ? "preset-filled-warning-500"
          : "preset-filled-error-500",
    ]}
  >
    {#if resolvedAt === undefined}
      <BellRingIcon />
    {:else}
      <CircleCheckIcon />
    {/if}
    {alertLabels[alert.kind]}
  </span>

  <p class="font-bold text-surface-700-300">
    {alert.clusterId === null ? "Bot" : `Cluster ${String(alert.clusterId).padStart(2, "0")}`}
  </p>
  <p class="grow text-sm text-surface-700-300">{alert.message}</p>

  <time class="text-xs text-surface-600-400" datetime={alert.startedAt}>
    {#if resolvedAt === undefined}
      for {formatDuration(now - startedAt)}
    {:else}
      {formatDuration(now - startedAt)} ago
      {#if resolvedAt > startedAt}
        · lasted {formatDuration(resolvedAt - startedAt)}
      {/if}
    {/if}
  </time>

  {#if alert.hasLogs}
    <button
      type="button"
      class="btn btn-sm hover:preset-tonal"
      aria-expanded={open}
      aria-controls={logsId}
      onclick={() => (open = !open)}
    >
      Logs
      <ChevronDownIcon class={["transition-transform", open && "rotate-180"]} />
    </button>
  {/if}

  {#if open}
    <div id={logsId} class="basis-full py-1">
      <svelte:boundary>
        <pre
          {@attach scrollToEnd}
          class="text-2xs max-h-72 overflow-auto pre">{#each await getAlertLogs(alert.id) as { content, stream }, index (index)}<span
              class={["block", stream === "STDERR" && "text-error-500"]}>{content}</span
            >{/each}</pre>

        {#snippet pending()}
          <div class="h-24 placeholder animate-pulse"></div>
        {/snippet}

        {#snippet failed(error, reset)}
          <BoundaryFailed {error} {reset} />
        {/snippet}
      </svelte:boundary>
    </div>
  {/if}
</li>
