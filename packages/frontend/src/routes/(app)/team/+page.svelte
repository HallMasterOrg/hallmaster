<script lang="ts">
  import { InfoIcon } from "@lucide/svelte";
  import { flip } from "svelte/animate";
  import { slide } from "svelte/transition";

  import BoundaryFailed from "#lib/components/BoundaryFailed.svelte";
  import { getUser } from "#lib/remotes/auth.remote.ts";
  import { getUsers } from "#lib/remotes/users.remote.ts";

  import AddDiscordTeam from "./components/AddDiscordTeam.svelte";
  import AddMember from "./components/AddMember.svelte";
  import MemberRow from "./components/MemberRow.svelte";

  const me = getUser();
  const users = getUsers();
</script>

<div>
  <h6 class="h6 font-normal">Team</h6>
  <p class="text-xs opacity-60">
    These Discord accounts can log in. Admins manage the bot, viewers can only look. The owner also
    manages this list.
  </p>
</div>

<svelte:boundary>
  {#if (await me).role === "OWNER"}
    <AddMember />
    <AddDiscordTeam />
  {:else}
    <p class="flex items-center gap-2 card preset-tonal-surface p-3 text-xs">
      <InfoIcon class="size-elem-base shrink-0" />
      Only the owner can manage members.
    </p>
  {/if}

  <ul class="flex flex-col gap-2">
    {#each await users as user (user.id)}
      <li
        class="flex items-center gap-3 card preset-outlined-surface-200-800 p-3"
        animate:flip={{ duration: 200 }}
        transition:slide={{ duration: 150 }}
      >
        <MemberRow {user} me={await me} />
      </li>
    {/each}
  </ul>

  {#snippet pending()}
    <ul class="flex flex-col gap-2">
      {#each { length: 2 }}
        <li class="flex items-center gap-3 card preset-outlined-surface-200-800 p-3">
          <div class="placeholder-circle size-10 animate-pulse"></div>
          <div class="flex grow flex-col gap-1">
            <div class="placeholder w-32 animate-pulse"></div>
            <div class="placeholder w-48 animate-pulse"></div>
          </div>
        </li>
      {/each}
    </ul>
  {/snippet}

  {#snippet failed(error, reset)}
    <BoundaryFailed {error} {reset} />
  {/snippet}
</svelte:boundary>
