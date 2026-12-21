<script lang="ts">
  import type { ProxyState } from "@hallmaster/backend/schemas";
  import {
    CircleAlertIcon,
    CircleCheckIcon,
    CircleOffIcon,
    LoaderCircleIcon,
  } from "@lucide/svelte";

  import { getProxy } from "#lib/remotes/proxy.remote.ts";
  import formatDuration from "#lib/utils/formatDuration.ts";

  const proxy = getProxy();

  let current = $derived(await proxy);

  const states = {
    RUNNING: { label: "Running", icon: CircleCheckIcon, class: "text-success-600-400" },
    STARTING: { label: "Starting", icon: LoaderCircleIcon, class: "text-warning-600-400" },
    UNHEALTHY: { label: "Unhealthy", icon: CircleAlertIcon, class: "text-error-600-400" },
    STOPPED: { label: "Stopped", icon: CircleAlertIcon, class: "text-error-600-400" },
    MISSING: { label: "Not running", icon: CircleOffIcon, class: "text-surface-700-300" },
  } satisfies Record<ProxyState, unknown>;

  let state = $derived(states[current.state]);
  let starting = $derived(current.state === "STARTING");

  $effect(() => {
    const interval = setInterval(() => proxy.refresh(), starting ? 2_000 : 5_000);

    return () => clearInterval(interval);
  });
</script>

<p class={["flex items-center gap-1.5 text-sm", state.class]} role="status">
  <state.icon class={["size-elem-sm", starting && "animate-spin"]} />
  {state.label}
  {#if current.startedAt}
    <span class="text-xs text-surface-700-300">
      for {formatDuration(Date.now() - Date.parse(current.startedAt))}
    </span>
  {/if}
</p>
