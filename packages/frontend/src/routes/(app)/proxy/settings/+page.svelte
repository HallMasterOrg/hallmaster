<script lang="ts">
  import { PlugIcon, WaypointsIcon } from "@lucide/svelte";

  import BoundaryFailed from "#lib/components/BoundaryFailed.svelte";
  import Section from "#lib/components/Section.svelte";

  import Settings from "../components/Settings.svelte";
  import Usage from "../components/Usage.svelte";
</script>

<div class="flex flex-col *:first:border-t-0 *:first:pt-1">
  <Section title="Proxy" icon={WaypointsIcon} hint="Rate limits shared by every cluster">
    <svelte:boundary>
      <Settings />

      {#snippet pending()}
        <div class="h-24 placeholder animate-pulse"></div>
      {/snippet}

      {#snippet failed(error, reset)}
        <BoundaryFailed {error} {reset} />
      {/snippet}
    </svelte:boundary>
  </Section>

  <Section title="Bot code" icon={PlugIcon} hint="Point the REST client at the proxy">
    <svelte:boundary>
      <Usage />

      {#snippet pending()}
        <div class="h-24 placeholder animate-pulse"></div>
      {/snippet}

      {#snippet failed(error, reset)}
        <BoundaryFailed {error} {reset} />
      {/snippet}
    </svelte:boundary>
  </Section>
</div>
