<script lang="ts">
  import type { ClustersStatsHistory } from "@hallmaster/backend/schemas";
  import { onMount } from "svelte";

  import { getClustersStatsHistory } from "#lib/remotes/clusters.remote.ts";
  import handleLiveError from "#lib/utils/handleLiveError.ts";

  import CPU from "./CPU.svelte";
  import Memory from "./Memory.svelte";

  let history = $state.raw<ClustersStatsHistory | null>(null);

  async function loadHistory() {
    const query = getClustersStatsHistory("1h");
    await query.refresh();
    history = await query;
  }

  onMount(() => {
    loadHistory().catch(handleLiveError);
  });
</script>

<CPU {history} />
<Memory {history} />
