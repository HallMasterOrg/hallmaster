<script lang="ts">
  import { page } from "$app/state";
  import type { LucideIcon } from "@lucide/svelte";

  interface Props {
    label: string;
    tabs: { label: string; icon: LucideIcon; path: string }[];
  }

  let { label, tabs }: Props = $props();
</script>

<nav class="flex gap-1 border-b border-surface-200-800" aria-label={label}>
  {#each tabs as { label, icon: Icon, path } (path)}
    {@const current = page.url.pathname === path}

    <a
      href={path}
      class={[
        "-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-sm",
        current
          ? "border-primary-500 font-bold"
          : "border-transparent text-surface-700-300 hover:border-surface-300-700",
      ]}
      aria-current={current ? "page" : undefined}
    >
      <Icon class="size-elem-base" />
      {label}
    </a>
  {/each}
</nav>
