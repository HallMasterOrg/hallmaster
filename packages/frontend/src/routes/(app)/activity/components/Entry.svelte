<script lang="ts">
  import type { ActivityEntry } from "@hallmaster/backend/schemas";
  import { ServerCogIcon, UserIcon, WorkflowIcon } from "@lucide/svelte";
  import { Avatar } from "@skeletonlabs/skeleton-svelte";

  import activityGroups from "#lib/utils/activityGroups.ts";
  import formatRelativeTime from "#lib/utils/formatRelativeTime.ts";

  type Props = {
    entry: ActivityEntry;
    now: number;
  };

  let { entry, now }: Props = $props();

  const actorIcons = { USER: UserIcon, CI: WorkflowIcon, SYSTEM: ServerCogIcon };
  const exact = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "medium" });

  let at = $derived(new Date(entry.at));
  let ActorIcon = $derived(actorIcons[entry.actor.kind]);
  let group = $derived(activityGroups[entry.group]);
</script>

<Avatar class="size-8 shrink-0 bg-surface-200-800">
  <Avatar.Image src={entry.actor.avatarUrl} alt="" />
  <Avatar.Fallback>
    <ActorIcon class="size-elem-sm" />
  </Avatar.Fallback>
</Avatar>

<p class="min-w-0 grow text-sm text-surface-700-300">
  <span class="font-bold text-surface-950-50">{entry.actor.name}</span>
  {entry.summary}
</p>

<span class="badge hidden shrink-0 preset-tonal-surface sm:inline-flex" title={group.label}>
  <group.icon />
  {group.label}
</span>

<time
  class="shrink-0 text-xs whitespace-nowrap text-surface-600-400"
  datetime={entry.at}
  title={exact.format(at)}
>
  {formatRelativeTime(at.getTime(), now)}
</time>
