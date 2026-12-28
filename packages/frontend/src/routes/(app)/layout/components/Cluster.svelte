<script lang="ts">
  import { ContainerIcon, CopyIcon, MinusIcon, PlusIcon } from "@lucide/svelte";

  import Widget from "#lib/components/Widget.svelte";
  import { LayoutManager } from "#lib/utils/LayoutManager.svelte.ts";

  import Shard from "./Shard.svelte";

  interface Props {
    index: number;
    layout: LayoutManager;
    cluster: LayoutManager["clusters"][number];
    editable: boolean;
  }

  let { index, layout, cluster, editable }: Props = $props();

  let cells = $derived(cluster.shards!.size + (editable ? 1 : 0));
</script>

{const columns = $derived(Math.max(1, Math.round(Math.sqrt(cells * (16 / 8)))))}
{const rows = $derived(Math.ceil(cells / columns))}

<Widget
  icon={ContainerIcon}
  title={`Cluster ${String(layout.ids[index]).padStart(2, "0")}`}
  value={cluster
    .shards!.values()
    .filter((state) => state !== "deleted")
    .toArray().length}
  class={{
    "flex aspect-video flex-col gap-2 rounded-lg border bg-surface-100-900 p-2": true,
    "border-surface-200-800": cluster.state === "unchanged" || cluster.state === "changed",
    "border-error-600-400": cluster.state === "deleted",
    "border-success-600-400": cluster.state === "added",
  }}
>
  {#snippet action()}
    {#if editable && cluster.state !== "deleted"}
      <div class="flex gap-1">
        <button
          class="btn-icon transition-colors btn-icon-sm hover:bg-surface-100-900 hover:text-error-800-200"
          aria-label="Remove the cluster"
          onclick={() => layout.remove(index)}
        >
          <MinusIcon />
        </button>
        <button
          class="btn-icon transition-colors btn-icon-sm hover:bg-surface-100-900"
          aria-label="Duplicate the cluster"
          onclick={() => layout.add(cluster.current.size)}
        >
          <CopyIcon />
        </button>
      </div>
    {/if}
  {/snippet}

  <div
    class={[
      "grid grow gap-1.5 overflow-y-auto",
      "*:@container *:flex *:items-center *:justify-center *:rounded-lg",
    ]}
    style:grid-template-columns="repeat({columns}, 1fr)"
    style:grid-template-rows="repeat({rows}, 1fr)"
  >
    {#each cluster.shards as [id, state]}
      <Shard {id} {state} />
    {/each}

    {#if editable && cluster.state !== "deleted"}
      <div class={["flex", "*:h-full *:w-full *:p-0"]}>
        <button
          class="btn-icon rounded-r-none text-surface-700-300 hover:bg-surface-100-900 hover:text-error-700-300"
          style:font-size="clamp(0.625rem, 30cqw, 2em)"
          aria-label="Remove a shard"
          onclick={() => {
            if (cluster.state === "added" && cluster.current.size === 1) layout.remove(index);
            else cluster.pop();
          }}
        >
          <MinusIcon />
        </button>
        <button
          class="btn-icon rounded-l-none text-surface-700-300 hover:bg-surface-100-900 hover:text-primary-700-300"
          style:font-size="clamp(0.625rem, 30cqw, 2em)"
          aria-label="Add a shard"
          onclick={() => cluster.add()}
        >
          <PlusIcon />
        </button>
      </div>
    {/if}
  </div>
</Widget>
