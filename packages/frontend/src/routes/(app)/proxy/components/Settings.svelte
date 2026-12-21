<script lang="ts">
  import type { ProxyState } from "@hallmaster/backend/schemas";
  import {
    CircleAlertIcon,
    CircleCheckIcon,
    CircleOffIcon,
    LoaderCircleIcon,
    RefreshCwIcon,
    TriangleAlertIcon,
  } from "@lucide/svelte";
  import { Switch } from "@skeletonlabs/skeleton-svelte";

  import ConfirmButton from "#lib/components/ConfirmButton.svelte";
  import { getUser } from "#lib/remotes/auth.remote.ts";
  import { getProxy, updateProxy, upgradeProxy } from "#lib/remotes/proxy.remote.ts";
  import canEdit from "#lib/utils/canEdit.ts";
  import formatDuration from "#lib/utils/formatDuration.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  import RedeployClusters from "../../settings/components/RedeployClusters.svelte";

  const proxy = getProxy();
  const editable = canEdit(await getUser());

  let current = $derived(await proxy);
  let savedLimit = $derived(current.globalLimit);
  let limit = $derived(savedLimit);
  let busy = $derived(!!updateProxy.pending || !!upgradeProxy.pending);
  let pending = $derived(current.clusters.total - current.clusters.proxied);
  let behind = $derived(current.enabled ? pending : current.clusters.proxied);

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

  function save(enabled: boolean, globalLimit: number) {
    toaster.promise(updateProxy({ enabled, globalLimit }), {
      loading: { title: enabled ? "Starting the proxy.." : "Saving.." },
      success: () => ({
        title: enabled ? "Proxy on" : "Proxy off",
        description:
          current.clusters.total === 0
            ? undefined
            : "Redeploy the clusters so they follow the change",
      }),
      error: toastError,
    });
  }

  function upgrade() {
    toaster.promise(upgradeProxy(), {
      loading: { title: "Pulling the image of the proxy.." },
      success: { title: "Proxy up to date", description: "The clusters were not cut off" },
      error: toastError,
    });
  }
</script>

<div class="flex flex-wrap items-center justify-between gap-3">
  <Switch
    checked={current.enabled}
    disabled={!editable || busy}
    onCheckedChange={({ checked }) => save(checked, current.globalLimit)}
  >
    <Switch.Control>
      <Switch.Thumb />
    </Switch.Control>
    <Switch.Label class="text-sm">Send the clusters through the proxy</Switch.Label>
    <Switch.HiddenInput />
  </Switch>

  <p class={["flex items-center gap-1.5 text-sm", state.class]} role="status">
    <state.icon class={["size-elem-sm", starting && "animate-spin"]} />
    {state.label}
    {#if current.startedAt}
      <span class="text-xs text-surface-700-300">
        for {formatDuration(Date.now() - Date.parse(current.startedAt))}
      </span>
    {/if}
  </p>
</div>

{#if current.error}
  <p class="flex items-start gap-1.5 text-xs text-error-600-400" role="alert">
    <TriangleAlertIcon class="size-elem-sm shrink-0" />
    {current.error}
  </p>
{/if}

<form
  class="flex flex-col gap-1"
  onsubmit={(event) => {
    event.preventDefault();
    save(current.enabled, limit);
  }}
>
  <label class="label-text text-xs text-surface-700-300" for="global-limit">
    Global limit, shared by every cluster
  </label>
  <div class="input flex items-center gap-1 overflow-hidden">
    <input
      id="global-limit"
      class="w-24 grow font-mono text-sm"
      type="number"
      min="1"
      max="100000"
      required
      readonly={!editable}
      bind:value={limit}
    />
    <span class="text-xs whitespace-nowrap text-surface-700-300">requests / second</span>
    {#if editable}
      <button
        class="btn btn-sm hover:preset-tonal"
        aria-label="Save the global limit"
        disabled={busy || limit === current.globalLimit}
      >
        Save
      </button>
    {/if}
  </div>
  <p class="text-xs text-surface-700-300">
    Discord allows 50 unless it raised the limit of the bot. Changed live, without a restart.
  </p>
</form>

<div class="flex flex-wrap items-center justify-between gap-3 pt-2">
  <p class="text-xs text-surface-700-300">
    {current.clusters.proxied} of {current.clusters.total} cluster{current.clusters.total === 1
      ? ""
      : "s"} deployed through the proxy
  </p>

  {#if editable && current.state !== "MISSING"}
    <ConfirmButton
      label="Update the proxy"
      icon={{ icon: RefreshCwIcon }}
      title="Pull the image again and swap the container, the clusters are never cut off"
      class="preset-tonal btn-sm"
      disabled={busy}
      onclick={upgrade}
    />
  {/if}
</div>

{#if behind > 0}
  <svelte:boundary>
    <RedeployClusters {editable} />
  </svelte:boundary>
{/if}
