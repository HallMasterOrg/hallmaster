<script lang="ts">
  import { appbar } from "../+layout.svelte";
  import type { LayoutProps } from "./$types";

  let { children }: LayoutProps = $props();
</script>

{@render appbar(["Administration", "Deployments"])}

<main class="mx-auto flex max-w-4xl flex-col">
  {@render children()}
</main>
