<script lang="ts">
  import preview from "#lib/assets/preview-instance.png";
  import LinkPreview from "#lib/components/LinkPreview.svelte";
  import Robot from "#lib/components/Robot.svelte";

  import type { LayoutProps } from "./$types";

  let { children }: LayoutProps = $props();
</script>

<LinkPreview
  title="Connect to your HallMaster instance"
  description="Log in with Discord to manage your bot: clusters, logs, stats and deployments."
  image={preview}
  color="#5865f2"
/>

<div
  class="grid min-h-dvh portrait:grid-rows-[auto_minmax(0,1fr)] landscape:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
>
  <main class="flex min-w-0 flex-col justify-center gap-2 px-[7vw] py-12 portrait:pt-[10vh]">
    <h1
      class="flex items-center gap-[0.2em] font-wordmark text-[min(3.7vw,5rem)] leading-none font-black uppercase portrait:text-[min(7vw,4rem)]"
    >
      <Robot class="size-[1.3em] shrink-0" />
      HallMaster
    </h1>

    {@render children()}
  </main>

  <div
    class="[container-type:size] pointer-events-none relative overflow-hidden landscape:sticky landscape:top-0 landscape:h-dvh"
  >
    <div
      class="absolute inset-0 flex items-center-safe justify-end [@container(max-height:9rem)]:hidden"
    >
      <Robot
        animated
        class="aspect-square w-[min(130vw,60dvh)] shrink-0 translate-x-1/4 text-surface-100 landscape:w-[54vw] dark:text-surface-800"
      />
    </div>
  </div>
</div>
