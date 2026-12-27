<script lang="ts">
  import BoundaryFailed from "#lib/components/BoundaryFailed.svelte";

  import RuntimeForm from "./RuntimeForm.svelte";
</script>

<div>
  <div class="flex flex-col gap-1">
    <h2 class="font-bold">Does your bot need anything to start?</h2>
    <p class="text-sm text-surface-700-300">
      A database URL, an API key... Add them as environment variables. The bot token is already
      passed as <code class="code">DISCORD_BOT_TOKEN</code>.
    </p>
  </div>

  <svelte:boundary>
    <RuntimeForm />

    {#snippet pending()}
      <div class="h-20 placeholder animate-pulse"></div>
    {/snippet}

    {#snippet failed(error, reset)}
      <BoundaryFailed {error} {reset} />
    {/snippet}
  </svelte:boundary>
</div>
