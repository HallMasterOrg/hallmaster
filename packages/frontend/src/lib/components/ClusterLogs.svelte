<script lang="ts">
  import type { ClusterLogs } from "@hallmaster/backend/schemas";
  import { Progress } from "@skeletonlabs/skeleton-svelte";
  import type { HTMLAttributes } from "svelte/elements";
  import { fade } from "svelte/transition";

  import ReversedVirtualList from "./ReversedVirtualList.svelte";

  interface Props extends HTMLAttributes<HTMLDivElement> {
    logs?: ClusterLogs;
  }

  let { logs, ...props }: Props = $props();
</script>

{#if logs}
  <ReversedVirtualList items={logs} {...props} class={["text-nowrap whitespace-pre", props.class]}>
    {#snippet children({ content, stream })}
      <p
        class={{
          "text-error-500": stream === "STDERR",
        }}
      >
        {content}
      </p>
    {/snippet}
  </ReversedVirtualList>
{:else}
  <div class="flex h-full w-full place-items-center px-12" in:fade={{ delay: 1000 }}>
    <Progress value={null}>
      <Progress.Track class={["h-[1em]", props.class]}>
        <Progress.Range class="bg-surface-400-600" />
      </Progress.Track>
    </Progress>
  </div>
{/if}
