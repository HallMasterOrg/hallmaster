<script lang="ts">
  import type { RemoteFormIssue } from "$app/server";
  import { type LucideIcon, TriangleAlertIcon } from "@lucide/svelte";
  import type { Snippet } from "svelte";
  import type { HTMLInputAttributes } from "svelte/elements";

  interface Props extends HTMLInputAttributes {
    label: string;
    icon?: LucideIcon;
    issues?: RemoteFormIssue[];
    suffix?: Snippet;
  }

  let { label, icon, issues, suffix, ...props }: Props = $props();
</script>

<label class="label">
  <div class={["ml-1 flex gap-1", issues && "text-error-500"]}>
    {#if issues}
      <TriangleAlertIcon class="size-elem-base" />
    {:else if icon}
      {const Icon = icon}
      <Icon class="size-elem-base" />
    {/if}

    <span class="label-text">
      {label}
      {#if props.required}
        <span class="text-primary-500">*</span>
      {/if}
    </span>
  </div>

  <div class="input flex items-center gap-1 overflow-hidden">
    <input {...props} class={["min-w-0 grow", props.class]} />
    {@render suffix?.()}
  </div>
</label>
