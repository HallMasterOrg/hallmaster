<script lang="ts" module>
  export { appbar };
</script>

<script lang="ts">
  import {
    BellIcon,
    ChartAreaIcon,
    ChevronRightIcon,
    ContainerIcon,
    HistoryIcon,
    LayoutDashboardIcon,
    RocketIcon,
    SettingsIcon,
    Users,
    WaypointsIcon,
  } from "@lucide/svelte";
  import { AppBar } from "@skeletonlabs/skeleton-svelte";

  import type { LayoutProps } from "./$types";
  import Navigation from "./components/navigation/Navigation.svelte";

  let { children }: LayoutProps = $props();

  const items = {
    "": [
      { label: "Clusters", icon: ContainerIcon, path: "/clusters" },
      { label: "Statistics", icon: ChartAreaIcon, path: "/stats" },
      { label: "Alerts", icon: BellIcon, path: "/alerts" },
    ],
    administration: [
      { label: "Layout", icon: LayoutDashboardIcon, path: "/layout" },
      { label: "Deployments", icon: RocketIcon, path: "/deployments" },
      { label: "Proxy", icon: WaypointsIcon, path: "/proxy" },
      { label: "Team", icon: Users, path: "/team" },
      { label: "Settings", icon: SettingsIcon, path: "/settings" },
      { label: "Activity", icon: HistoryIcon, path: "/activity" },
    ],
  };
</script>

{#snippet appbar(breadcrumbs: string[])}
  <AppBar class="bg-surface-50-950">
    <AppBar.Toolbar class="grid-cols-[1fr_2fr_1fr]">
      <AppBar.Lead>
        <ol class="flex items-center gap-2 text-xs">
          {#each breadcrumbs as label, index}
            {#if index !== 0}
              <li class="opacity-50" aria-hidden="true">
                <ChevronRightIcon class="size-elem-sm" />
              </li>
            {/if}

            <li class="capitalize">{label}</li>
          {/each}
        </ol>
      </AppBar.Lead>
    </AppBar.Toolbar>
  </AppBar>
{/snippet}

<div class="grid grid-cols-[auto_1fr]">
  <Navigation {items} />

  <div class="px-4">
    {@render children()}

    <footer class="h-12"></footer>
  </div>
</div>
