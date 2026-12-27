<script lang="ts">
  import { BotIcon, UserIcon, VariableIcon, type LucideIcon } from "@lucide/svelte";
  import { Steps } from "@skeletonlabs/skeleton-svelte";
  import type { Component } from "svelte";

  import type { PageProps } from "./$types";
  import Account from "./components/Account.svelte";
  import Bot from "./components/Bot.svelte";
  import Runtime from "./components/Runtime.svelte";

  type Step = {
    title: PageProps["data"]["step"];
    icon: LucideIcon;
    content: Component;
  };

  const steps: Step[] = [
    { title: "account", icon: UserIcon, content: Account },
    { title: "bot", icon: BotIcon, content: Bot },
    { title: "runtime", icon: VariableIcon, content: Runtime },
  ];

  let { data }: PageProps = $props();

  let step = $derived(steps.findIndex(({ title }) => title === data.step));
</script>

<p class="text-sm opacity-60 lg:text-lg">Welcome aboard, let's set things up in a few clicks</p>

<Steps {step} count={steps.length} class="mt-8 max-w-xl gap-6">
  <Steps.List>
    {#each steps as { title, icon }, index}
      {const IndicatorIcon = icon}
      <Steps.Item {index}>
        <Steps.Indicator>
          <IndicatorIcon class="size-elem-base" />
        </Steps.Indicator>
        <span class={["capitalize", index !== step && "max-sm:sr-only"]}>{title}</span>
        <Steps.Separator />
      </Steps.Item>
    {/each}
  </Steps.List>

  {#key step}
    {const Content = steps[step].content}
    <Steps.Content index={step} class="*:flex *:flex-col *:gap-4">
      <Content />
    </Steps.Content>
  {/key}
</Steps>
