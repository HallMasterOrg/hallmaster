<script lang="ts">
  import { RefreshCwIcon } from "@lucide/svelte";

  import { addDiscordTeam } from "#lib/remotes/users.remote.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  function addedTitle(count: number) {
    if (count === 0) return "Everyone in the Discord team can already log in";
    if (count === 1) return "1 member of the Discord team added";

    return `${count} members of the Discord team added`;
  }

  async function add() {
    try {
      const added = await addDiscordTeam();
      toaster.success({ title: addedTitle(added.length) });
    } catch (error) {
      toaster.error(toastError(error));
    }
  }
</script>

<div class="flex items-center gap-3 card preset-filled-surface-100-900 p-4">
  <div class="flex min-w-0 grow flex-col">
    <p class="text-sm">Discord team</p>
    <p class="text-xs opacity-60">
      Adds the admins and developers of the team that owns the bot in the Discord Developer Portal.
      Members added by hand stay.
    </p>
  </div>

  <button
    class="btn shrink-0 preset-tonal-primary px-3 py-1.5 text-sm"
    disabled={!!addDiscordTeam.pending}
    onclick={add}
  >
    <RefreshCwIcon class={addDiscordTeam.pending ? "animate-spin" : ""} />
    Sync with the team
  </button>
</div>
