<script lang="ts">
  import { RefreshCwIcon, TriangleAlertIcon } from "@lucide/svelte";
  import { Switch } from "@skeletonlabs/skeleton-svelte";

  import ConfirmButton from "#lib/components/ConfirmButton.svelte";
  import { getUser } from "#lib/remotes/auth.remote.ts";
  import { getProxy, updateProxy, upgradeProxy } from "#lib/remotes/proxy.remote.ts";
  import canEdit from "#lib/utils/canEdit.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  import RedeployClusters from "../../settings/components/RedeployClusters.svelte";
  import Status from "./Status.svelte";

  const proxy = getProxy();
  const editable = canEdit(await getUser());

  let current = $derived(await proxy);
  let savedLimit = $derived(current.globalLimit);
  let limit = $derived(savedLimit);
  let busy = $derived(!!updateProxy.pending || !!upgradeProxy.pending);
  let pending = $derived(current.clusters.total - current.clusters.proxied);
  let behind = $derived(current.enabled ? pending : current.clusters.proxied);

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

  <Status />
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
