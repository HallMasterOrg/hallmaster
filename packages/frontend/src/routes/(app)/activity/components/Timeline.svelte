<script lang="ts">
  import type { ActivityEntry, ActivityQuery } from "@hallmaster/backend/schemas";
  import { groupBy } from "es-toolkit";
  import { onMount } from "svelte";

  import { getActivity } from "#lib/remotes/activity.remote.ts";
  import formatDay from "#lib/utils/formatDay.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  import Entry from "./Entry.svelte";

  let { filters }: { filters: Pick<ActivityQuery, "actor" | "group"> } = $props();

  let firstPage = $derived(await getActivity(filters));
  let more = $state<ActivityEntry[]>([]);
  let cursor = $state<string | null>();
  let loading = $state(false);
  let now = $state(Date.now());

  let next = $derived(cursor === undefined ? firstPage.nextCursor : cursor);
  let days = $derived(
    Object.entries(
      groupBy([...firstPage.entries, ...more], ({ at }) => formatDay(new Date(at), new Date(now))),
    ),
  );

  onMount(() => {
    const interval = setInterval(() => {
      now = Date.now();
    }, 30_000);

    return () => clearInterval(interval);
  });

  async function loadMore(from: string) {
    loading = true;

    try {
      const page = await getActivity({ ...filters, cursor: from });
      more.push(...page.entries);
      cursor = page.nextCursor;
    } catch (error) {
      toaster.error(toastError(error));
    } finally {
      loading = false;
    }
  }
</script>

{#each days as [day, entries] (day)}
  <section class="flex flex-col gap-2" aria-label={day}>
    <h6 class="h6">{day}</h6>
    <ul
      class="divide-y divide-surface-200-800 card border border-surface-200-800 preset-filled-surface-100-900"
    >
      {#each entries as entry (entry.id)}
        <li class="flex items-center gap-3 px-4 py-2">
          <Entry {entry} {now} />
        </li>
      {/each}
    </ul>
  </section>
{:else}
  <p
    class="card border border-dashed border-surface-300-700 p-4 text-center text-sm text-surface-700-300"
  >
    Nothing happened here yet
  </p>
{/each}

{#if next !== null}
  <button class="mx-auto btn preset-tonal" disabled={loading} onclick={() => loadMore(next)}>
    {loading ? "Loading.." : "Load more"}
  </button>
{/if}
