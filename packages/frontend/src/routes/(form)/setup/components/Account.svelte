<script lang="ts">
  import DiscordLogin from "#lib/components/DiscordLogin.svelte";
</script>

<div>
  <p class="text-sm">
    Log in with the Discord account set in OWNER_DISCORD_ID. It becomes the owner of this instance.
  </p>

  <DiscordLogin />
</div>
