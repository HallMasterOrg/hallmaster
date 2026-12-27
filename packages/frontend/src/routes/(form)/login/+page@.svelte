<script lang="ts">
  import DiscordLogin from "#lib/components/DiscordLogin.svelte";
  import Robot from "#lib/components/Robot.svelte";
</script>

<div
  class="grid h-dvh min-h-fit portrait:grid-rows-[auto_minmax(0,1fr)] landscape:grid-cols-[3fr_2fr]"
>
  <main class="flex flex-col justify-center gap-10 px-[7vw] py-12 portrait:pt-[10vh]">
    <div class="flex flex-col gap-2">
      <h1
        class="flex items-center gap-[0.2em] font-wordmark text-[min(3.7vw,5rem)] leading-none font-black uppercase portrait:text-[min(7vw,4rem)]"
      >
        <Robot class="size-[1.3em] shrink-0" />
        HallMaster
      </h1>
      <p class="text-sm opacity-60 lg:text-lg">Log in to manage your bot</p>
    </div>

    <div class="flex max-w-sm flex-col gap-4">
      <DiscordLogin />
    </div>
  </main>

  <div
    class="pointer-events-none flex items-center-safe justify-end overflow-hidden landscape:h-dvh"
  >
    <Robot
      animated
      class="aspect-square w-[min(130vw,60dvh)] shrink-0 translate-x-1/4 text-surface-100 landscape:w-[54vw] dark:text-surface-800"
    />
  </div>
</div>
