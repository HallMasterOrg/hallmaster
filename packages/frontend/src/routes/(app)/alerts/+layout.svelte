<script lang="ts">
  import { RotateCcwClockIcon, SendIcon } from "@lucide/svelte";

  import PageTabs from "#lib/components/PageTabs.svelte";

  import { appbar } from "../+layout.svelte";
  import type { LayoutProps } from "./$types";

  let { children }: LayoutProps = $props();

  const tabs = [
    { label: "History", icon: RotateCcwClockIcon, path: "/alerts" },
    { label: "Discord notifications", icon: SendIcon, path: "/alerts/notifications" },
  ];
</script>

{@render appbar(["Alerts"])}

<main class="mx-auto flex max-w-4xl flex-col gap-4">
  <PageTabs label="Alerts" {tabs} />

  {@render children()}
</main>
