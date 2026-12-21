<script lang="ts">
  import type { DeploymentRecord } from "@hallmaster/backend/schemas";
  import {
    ChevronLeftIcon,
    ChevronRightIcon,
    CircleCheckIcon,
    CircleXIcon,
    LoaderCircleIcon,
    Undo2Icon,
  } from "@lucide/svelte";
  import { Switch } from "@skeletonlabs/skeleton-svelte";
  import { onMount } from "svelte";

  import BoundaryFailed from "#lib/components/BoundaryFailed.svelte";
  import ConfirmButton from "#lib/components/ConfirmButton.svelte";
  import Section from "#lib/components/Section.svelte";
  import { getUser } from "#lib/remotes/auth.remote.ts";
  import {
    getDeployments,
    getDeploymentSettings,
    rollBack,
    updateDeploymentSettings,
  } from "#lib/remotes/deployments.remote.ts";
  import canEdit from "#lib/utils/canEdit.ts";
  import formatDuration from "#lib/utils/formatDuration.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  const PER_PAGE = 20;

  let page = $state(1);
  let now = $state(Date.now());

  const deployments = $derived(getDeployments({ page, limit: PER_PAGE }));
  const settings = getDeploymentSettings();
  const editable = canEdit(await getUser());

  const statuses = {
    RUNNING: { label: "deploying", icon: LoaderCircleIcon, preset: "preset-filled-warning-500" },
    SUCCEEDED: { label: "succeeded", icon: CircleCheckIcon, preset: "preset-filled-success-500" },
    FAILED: { label: "failed", icon: CircleXIcon, preset: "preset-filled-error-500" },
  } satisfies Record<DeploymentRecord["status"], unknown>;

  onMount(() => {
    const interval = setInterval(() => {
      now = Date.now();
      void deployments.refresh();
    }, 5_000);

    return () => clearInterval(interval);
  });

  function origin({ source, triggeredBy }: DeploymentRecord) {
    switch (source) {
      case "CI":
        return "CI";
      case "DASHBOARD":
        return triggeredBy?.name ?? "Dashboard";
      case "ROLLBACK":
        return `Rolled back by ${triggeredBy?.name ?? "someone"}`;
      case "AUTO_ROLLBACK":
        return "Automatic rollback";
    }
  }

  function toggleAutoRollback(autoRollback: boolean) {
    toaster.promise(updateDeploymentSettings({ autoRollback }), {
      loading: { title: "Saving the setting.." },
      success: { title: autoRollback ? "Automatic rollback on" : "Automatic rollback off" },
      error: toastError,
    });
  }

  function rollBackTo({ id, tag }: DeploymentRecord) {
    toaster.promise(
      rollBack(id).then(() => deployments.refresh()),
      {
        loading: { title: "Starting the rollback.." },
        success: {
          title: `Rolling back to ${tag}`,
          description:
            "One by one, each once the previous one is ready. A failure brings every cluster back",
        },
        error: toastError,
      },
    );
  }
</script>

{#snippet row(deployment: DeploymentRecord, busy: boolean)}
  {@const status = statuses[deployment.status]}
  {@const startedAt = Date.parse(deployment.startedAt)}
  {@const finishedAt =
    deployment.finishedAt === null ? undefined : Date.parse(deployment.finishedAt)}

  <li
    class="flex flex-wrap items-center gap-x-3 gap-y-1 card border border-surface-200-800 preset-filled-surface-100-900 px-4 py-2"
  >
    <span class={["badge font-bold", status.preset]}>
      <status.icon class={{ "animate-spin": deployment.status === "RUNNING" }} />
      {status.label}
    </span>

    <p class="font-mono font-bold" title={`${deployment.serverName}/${deployment.image}`}>
      {deployment.tag}
    </p>
    {#if deployment.live}
      <span class="badge preset-tonal-primary text-xs">live</span>
    {/if}

    <p class="grow text-sm text-surface-700-300">{origin(deployment)}</p>

    <time class="text-xs text-surface-600-400" datetime={deployment.startedAt}>
      {#if finishedAt === undefined}
        for {formatDuration(now - startedAt)}
      {:else}
        {formatDuration(now - startedAt)} ago · took {formatDuration(finishedAt - startedAt)}
      {/if}
    </time>

    {#if deployment.rollbackable && editable}
      <ConfirmButton
        label="Roll back"
        icon={{ icon: Undo2Icon }}
        class="preset-tonal btn-sm"
        title={busy
          ? "Wait for the current deployment to end"
          : `Replace the clusters one by one with ${deployment.tag}`}
        disabled={busy || !!rollBack.pending}
        onclick={() => rollBackTo(deployment)}
      />
    {/if}

    {#if deployment.message}
      <p class="basis-full text-sm text-error-600-400">{deployment.message}</p>
    {/if}
  </li>
{/snippet}

<header class="pb-5">
  <h2 class="h6 font-normal">Deployments</h2>
</header>

<Section title="Automatic rollback" icon={Undo2Icon} hint="When a deployment fails">
  <svelte:boundary>
    <Switch
      checked={(await settings).autoRollback}
      onCheckedChange={({ checked }) => toggleAutoRollback(checked)}
      disabled={!editable || !!updateDeploymentSettings.pending}
    >
      <Switch.Control>
        <Switch.Thumb />
      </Switch.Control>
      <Switch.Label class="text-sm">Roll back automatically when a deploy fails</Switch.Label>
      <Switch.HiddenInput />
    </Switch>
    <p class="text-xs text-surface-700-300">
      A failed deploy already brings every cluster back to its previous container. When that fails
      too, HallMaster redeploys the last successful deployment of the saved image, once.
    </p>

    {#snippet pending()}
      <div class="h-6 placeholder w-80 animate-pulse"></div>
    {/snippet}

    {#snippet failed(error, reset)}
      <BoundaryFailed {error} {reset} />
    {/snippet}
  </svelte:boundary>
</Section>

<section class="flex flex-col gap-2 border-t border-surface-200-800 pt-5" aria-labelledby="history">
  <h6 id="history" class="h6">History</h6>

  <svelte:boundary>
    {@const { items, total } = await deployments}
    {@const pages = Math.max(Math.ceil(total / PER_PAGE), 1)}
    {@const busy = items.some(({ status }) => status === "RUNNING")}

    <ul class="flex flex-col gap-2">
      {#each items as deployment (deployment.id)}
        {@render row(deployment, busy)}
      {:else}
        <li
          class="card border border-dashed border-surface-300-700 p-4 text-center text-sm text-surface-700-300"
        >
          No deployment yet
        </li>
      {/each}
    </ul>

    {#if pages > 1}
      <nav class="flex items-center justify-end gap-2 text-sm" aria-label="Pages">
        <button
          class="btn-icon btn-icon-sm hover:preset-tonal"
          aria-label="Previous page"
          disabled={page === 1}
          onclick={() => page--}
        >
          <ChevronLeftIcon />
        </button>
        <span>Page {page} of {pages}</span>
        <button
          class="btn-icon btn-icon-sm hover:preset-tonal"
          aria-label="Next page"
          disabled={page >= pages}
          onclick={() => page++}
        >
          <ChevronRightIcon />
        </button>
      </nav>
    {/if}

    {#snippet pending()}
      {#each { length: 4 }}
        <div class="h-12 placeholder animate-pulse"></div>
      {/each}
    {/snippet}

    {#snippet failed(error, reset)}
      <BoundaryFailed {error} {reset} />
    {/snippet}
  </svelte:boundary>
</section>
