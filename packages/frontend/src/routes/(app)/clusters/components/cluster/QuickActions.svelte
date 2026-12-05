<script lang="ts">
  import type { Cluster } from "@hallmaster/backend/schemas";
  import { PlayIcon, RotateCcwIcon, SquareIcon } from "@lucide/svelte";

  import {
    getClusters,
    restartCluster,
    startCluster,
    stopCluster,
  } from "#lib/remotes/clusters.remote.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  type Props = {
    id: Cluster["id"];
    status: Cluster["status"];
  };

  let { id, status }: Props = $props();

  let actions = $derived.by(() => {
    const paddedId = String(id).padStart(2, "0");

    return [
      {
        label: "start",
        remote: startCluster,
        icon: PlayIcon,
        require: ["STOPPED", "ERROR"],
        loading: {
          title: `Starting cluster ${paddedId}`,
        },
        success: {
          title: `Cluster ${paddedId} successfully started`,
        },
      },
      {
        label: "restart",
        remote: restartCluster,
        icon: RotateCcwIcon,
        require: ["RUNNING"],
        loading: {
          title: `Restarting cluster ${paddedId}`,
        },
        success: {
          title: `Cluster ${paddedId} successfully restarted`,
        },
      },
      {
        label: "stop",
        remote: stopCluster,
        icon: SquareIcon,
        require: ["RUNNING"],
        loading: {
          title: `Stopping cluster ${paddedId}`,
        },
        success: {
          title: `Cluster ${paddedId} successfully stopped`,
        },
      },
    ] as const;
  });
</script>

<div class="flex gap-1">
  {#each actions as { require, remote, icon, label, loading, success }}
    {#if require.some((value) => value === status)}
      {let isLoading = $state(false)}
      {const Icon = icon}

      <button
        class="btn-icon"
        title={label}
        aria-label={`${label} cluster ${String(id).padStart(2, "0")}`}
        onclick={() => {
          isLoading = true;
          toaster.promise(remote(id), {
            loading,
            success,
            error(error) {
              getClusters().refresh();
              return toastError(error);
            },
            finally() {
              isLoading = false;
            },
          });
        }}
        disabled={isLoading}
      >
        <Icon />
      </button>
    {/if}
  {/each}
</div>
