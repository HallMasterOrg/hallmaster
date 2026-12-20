<script lang="ts">
  import { clusterName, clusterStates, toneText, type ServerLookupResult } from "../format.ts";

  interface Props {
    value: string;
    result: ServerLookupResult;
  }

  let { value = $bindable(), result }: Props = $props();
</script>

<form method="GET" onsubmit={(event) => event.preventDefault()}>
  <label class="block text-sm font-medium" for="server">Find your server</label>
  <input
    id="server"
    name="server"
    class="mt-2 w-full max-w-sm rounded-md border border-(--line) bg-(--field) px-3 py-2 text-sm text-(--ink) tabular-nums placeholder:text-(--faint) focus:border-(--muted) focus:outline-none"
    placeholder="Paste your server ID"
    aria-describedby="server-result"
    inputmode="numeric"
    autocomplete="off"
    spellcheck="false"
    bind:value
  />
</form>

<p id="server-result" class="mt-2 min-h-5 text-sm" aria-live="polite">
  {#if result.guildId === ""}
    <span class="text-(--faint)">
      In Discord, turn on Developer Mode, then right-click your server and copy its ID.
    </span>
  {:else if !result.valid}
    <span class="text-(--muted)">A server ID is a number of 17 to 20 digits.</span>
  {:else if result.shard === null}
    <span class="text-(--muted)">The bot has no shards yet.</span>
  {:else if result.cluster === undefined}
    Your server is on shard {result.shard}, which no cluster runs right now.
  {:else}
    {@const health = clusterStates[result.cluster.state]}
    Your server is on shard {result.shard} ({clusterName(result.cluster.id)}), which is
    <span class={["font-medium", toneText[health.tone]]}>{health.sentence}</span>.
  {/if}
</p>
