<script lang="ts">
  import type { DiscordPlatformStatus } from "@hallmaster/backend/schemas";
  import { ArrowUpRightIcon } from "@lucide/svelte";

  import { discordStates, formatMoment, toneDot, toneText } from "../format.ts";

  interface Props {
    discord: DiscordPlatformStatus;
  }

  let { discord }: Props = $props();
</script>

<section aria-labelledby="discord">
  <div class="flex items-baseline justify-between gap-4">
    <h2 id="discord" class="text-base font-semibold">Discord</h2>
    <a
      class="inline-flex items-center gap-0.5 text-xs text-(--muted) hover:text-(--ink)"
      href="https://discordstatus.com"
      target="_blank"
      rel="noreferrer"
    >
      discordstatus.com
      <ArrowUpRightIcon class="size-3" />
    </a>
  </div>
  <p class="mt-1 text-sm text-(--muted)">
    The bot connects through these Discord services. When they struggle, the bot can be slow or
    unreachable even though it runs.
  </p>

  <ul class="mt-4 divide-y divide-(--line) rounded-md border border-(--line)">
    {#each discord.components as component (component.name)}
      {@const health = discordStates[component.state]}
      <li class="flex items-center justify-between gap-4 px-5 py-3 text-sm sm:px-6">
        <span class="font-medium">{component.name}</span>
        <span class={["flex items-center gap-2", toneText[health.tone]]}>
          <span class={["size-2 rounded-full", toneDot[health.tone]]}></span>
          {health.label}
        </span>
      </li>
    {/each}

    {#each discord.incidents as incident (incident.id)}
      <li class="px-5 py-3 text-sm sm:px-6">
        <a
          class="group flex items-start justify-between gap-4"
          href={incident.url}
          target="_blank"
          rel="noreferrer"
        >
          <span class="min-w-0">
            <span class="font-medium text-(--warn) group-hover:underline">{incident.name}</span>
            <span class="mt-0.5 block text-(--muted)">
              Reported by Discord since {formatMoment(incident.startedAt)}
            </span>
          </span>
          <ArrowUpRightIcon class="mt-0.5 size-4 shrink-0 text-(--faint)" />
        </a>
      </li>
    {/each}
  </ul>
</section>
