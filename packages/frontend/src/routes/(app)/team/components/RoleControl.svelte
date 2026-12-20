<script lang="ts">
  import type { MemberRole } from "@hallmaster/backend/schemas";
  import { EyeIcon, ShieldUserIcon } from "@lucide/svelte";
  import { SegmentedControl } from "@skeletonlabs/skeleton-svelte";

  type Props = {
    value: MemberRole;
    label: string;
    name?: string;
    disabled?: boolean;
    onchange?: (role: MemberRole) => void;
  };

  let { value = $bindable(), label, name, disabled, onchange }: Props = $props();

  const roles = [
    { role: "ADMIN", text: "Admin", icon: ShieldUserIcon },
    { role: "VIEWER", text: "Viewer", icon: EyeIcon },
  ] satisfies { role: MemberRole; text: string; icon: unknown }[];
</script>

<SegmentedControl
  {value}
  {name}
  {disabled}
  aria-label={label}
  onValueChange={(details) => {
    value = details.value as MemberRole;
    onchange?.(value);
  }}
>
  <SegmentedControl.Control class="p-0.5">
    <SegmentedControl.Indicator class="preset-filled-primary-500" />
    {#each roles as { role, text, icon: Icon } (role)}
      <SegmentedControl.Item value={role} class="gap-1 px-2 py-1 text-xs">
        <SegmentedControl.ItemText
          class="flex items-center gap-1 data-[state=checked]:text-primary-contrast-500"
        >
          <Icon class="size-elem-xs" />
          {text}
        </SegmentedControl.ItemText>
        <SegmentedControl.ItemHiddenInput />
      </SegmentedControl.Item>
    {/each}
  </SegmentedControl.Control>
</SegmentedControl>
