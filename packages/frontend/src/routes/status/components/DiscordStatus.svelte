<script lang="ts">
  import type { DiscordPlatformStatus } from "@hallmaster/backend/schemas";
  import { ArrowUpRightIcon, RadioTowerIcon } from "@lucide/svelte";

  import { discordStates, formatMoment, toneDot, toneText } from "../format.ts";

  interface Props {
    discord: DiscordPlatformStatus;
  }

  let { discord }: Props = $props();
</script>

<section aria-labelledby="discord">
  <div class="flex items-baseline justify-between gap-4">
    <h2 id="discord" class="flex items-center gap-1.5 h6">
      <RadioTowerIcon class="size-elem-lg text-primary-800-200" />
      Discord
    </h2>
    <a
      class="inline-flex items-center gap-0.5 text-xs text-surface-700-300 hover:text-surface-950-50"
      href="https://discordstatus.com"
      target="_blank"
      rel="noreferrer"
    >
      discordstatus.com
      <ArrowUpRightIcon class="size-3" />
    </a>
  </div>
  <p class="mt-1 text-sm text-surface-700-300">
    The bot connects through these Discord services. When they struggle, the bot can be slow or
    unreachable even though it runs.
  </p>

  <ul
    class="mt-4 divide-y divide-surface-200-800 card border border-surface-200-800 preset-filled-surface-100-900"
  >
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
            <span class="font-medium text-warning-600-400 group-hover:underline"
              >{incident.name}</span
            >
            <span class="mt-0.5 block text-surface-700-300">
              Reported by Discord since {formatMoment(incident.startedAt)}
            </span>
          </span>
          <ArrowUpRightIcon class="mt-0.5 size-4 shrink-0 text-surface-600-400" />
        </a>
      </li>
    {/each}
  </ul>
</section>
