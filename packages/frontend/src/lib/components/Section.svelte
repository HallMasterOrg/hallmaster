<script lang="ts">
  import type { LucideIcon } from "@lucide/svelte";
  import type { Snippet } from "svelte";

  interface Props {
    title: string;
    hint: string;
    icon?: LucideIcon;
    children: Snippet;
  }

  let { title, hint, icon, children }: Props = $props();
</script>

<section class="grid gap-x-8 gap-y-3 border-t border-surface-200-800 py-5 md:grid-cols-[12rem_1fr]">
  <div>
    <h3 class="flex items-center gap-1.5 text-sm font-bold">
      {#if icon}
        {const Icon = icon}
        <Icon class="size-elem-sm text-surface-700-300" />
      {/if}
      {title}
    </h3>
    <p class="text-xs text-surface-700-300">{hint}</p>
  </div>
  <div class="flex min-w-0 flex-col gap-2">
    {@render children()}
  </div>
</section>
