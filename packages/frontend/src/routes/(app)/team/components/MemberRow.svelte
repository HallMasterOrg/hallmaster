<script lang="ts">
  import type { MemberRole, User } from "@hallmaster/backend/schemas";
  import { CrownIcon, EyeIcon, ShieldUserIcon, UserIcon, UserXIcon } from "@lucide/svelte";
  import { Avatar } from "@skeletonlabs/skeleton-svelte";

  import ConfirmButton from "#lib/components/ConfirmButton.svelte";
  import { changeRole, removeMember, transferOwnership } from "#lib/remotes/users.remote.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  import RoleControl from "./RoleControl.svelte";

  type Props = {
    user: User;
    me: User;
  };

  let { user, me }: Props = $props();

  let name = $derived(user.displayName ?? user.username);
  let role = $derived(user.role);

  const addedOn = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

  const roles = {
    ADMIN: { label: "Admin", icon: ShieldUserIcon, article: "an admin" },
    VIEWER: { label: "Viewer", icon: EyeIcon, article: "a viewer" },
  } satisfies Record<MemberRole, unknown>;

  function switchRole(next: MemberRole) {
    toaster.promise(changeRole({ id: user.id, role: next }), {
      loading: { title: `Making ${name} ${roles[next].article}..` },
      success: { title: `${name} is now ${roles[next].article}` },
      error: (error) => {
        role = user.role;
        return toastError(error);
      },
    });
  }

  function makeOwner() {
    toaster.promise(transferOwnership(user.id), {
      loading: { title: `Transferring the ownership to ${name}..` },
      success: { title: `${name} is now the owner` },
      error: toastError,
    });
  }

  function remove() {
    toaster.promise(removeMember(user.id), {
      loading: { title: `Removing ${name}..` },
      success: { title: `${name} can no longer log in` },
      error: toastError,
    });
  }
</script>

<Avatar class="size-10 shrink-0 bg-surface-200-800">
  <Avatar.Image src={user.avatarUrl} />
  <Avatar.Fallback>
    <UserIcon />
  </Avatar.Fallback>
</Avatar>

<div class="flex min-w-0 grow flex-col">
  <p class="flex items-center gap-2 text-sm font-bold">
    <span class="truncate">{name}</span>
    {#if user.id === me.id}
      <span class="text-2xs badge preset-tonal-primary">You</span>
    {/if}
  </p>
  <p class="truncate text-xs opacity-60">
    @{user.username} · added {addedOn.format(new Date(user.createdAt))}
  </p>
</div>

{#if role === "OWNER"}
  <span class="badge preset-tonal-warning">
    <CrownIcon />
    Owner
  </span>
{:else if me.role === "OWNER"}
  <RoleControl bind:value={role} label={`Role of ${name}`} onchange={switchRole} />

  <div class="flex gap-1">
    <ConfirmButton
      aria-label={`Make ${name} the owner`}
      title={user.role === "ADMIN" ? "Make owner" : "Make them an admin first"}
      icon={{ icon: CrownIcon }}
      class="hover:text-warning-500"
      disabled={user.role !== "ADMIN"}
      onclick={makeOwner}
    />
    <ConfirmButton
      aria-label={`Remove ${name}`}
      title="Remove"
      icon={{ icon: UserXIcon }}
      class="hover:text-error-500"
      onclick={remove}
    />
  </div>
{:else}
  {const { label, icon: Icon } = roles[role]}
  <span class="badge preset-tonal-surface">
    <Icon />
    {label}
  </span>
{/if}
