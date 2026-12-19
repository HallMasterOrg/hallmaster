<script lang="ts">
  import { BotIcon, UserIcon, type LucideIcon } from "@lucide/svelte";
  import { Steps } from "@skeletonlabs/skeleton-svelte";
  import type { Component } from "svelte";

  import type { PageProps } from "./$types";
  import Account from "./components/Account.svelte";
  import Bot from "./components/Bot.svelte";

  type Step = {
    title: string;
    icon: LucideIcon;
    content: Component;
  };

  const steps: Step[] = [
    { title: "account", icon: UserIcon, content: Account },
    { title: "bot", icon: BotIcon, content: Bot },
  ];

  let { data }: PageProps = $props();

  let step = $derived(steps.findIndex(({ title }) => title === data.step));
</script>

<Steps {step} count={steps.length}>
  {const Icon = steps[step].icon}
  <div class="flex justify-center gap-2">
    <Icon class="size-elem-6xl flex-2" />
    <div class="flex-5">
      <p class="text-sm font-bold">Welcome aboard</p>
      <p class="text-xs">Let's set things up in a few clicks.</p>
    </div>
  </div>

  <Steps.List>
    {#each steps as { title, icon }, index}
      {const IndicatorIcon = icon}
      <Steps.Item {index}>
        <Steps.Indicator>
          <IndicatorIcon class="size-elem-base" />
        </Steps.Indicator>
        <span class="capitalize">{title}</span>
        <Steps.Separator />
      </Steps.Item>
    {/each}
  </Steps.List>

  {#each steps as { content }, index}
    {const Content = content}
    <Steps.Content {index} class="*:flex *:flex-col *:gap-4">
      <Content />
    </Steps.Content>
  {/each}
</Steps>
