<script lang="ts">
  import { ActivityIcon, SettingsIcon } from "@lucide/svelte";

  import PageTabs from "#lib/components/PageTabs.svelte";

  import { appbar } from "../+layout.svelte";
  import type { LayoutProps } from "./$types";

  let { children }: LayoutProps = $props();

  const tabs = [
    { label: "Activity", icon: ActivityIcon, path: "/proxy" },
    { label: "Settings", icon: SettingsIcon, path: "/proxy/settings" },
  ];
</script>

{@render appbar(["Administration", "Proxy"])}

<main class="mx-auto flex max-w-4xl flex-col gap-4">
  <PageTabs label="Proxy" {tabs} />

  {@render children()}
</main>
