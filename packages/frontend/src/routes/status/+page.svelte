<script lang="ts">
  import { page } from "$app/state";
  import type { PublicCluster, PublicStatus } from "@hallmaster/backend/schemas";
  import {
    BotIcon,
    CircleAlertIcon,
    CircleCheckIcon,
    CircleDashedIcon,
    ContainerIcon,
    TriangleAlertIcon,
    WrenchIcon,
  } from "@lucide/svelte";
  import { onMount } from "svelte";

  import preview from "#lib/assets/preview-status.png";
  import LinkPreview from "#lib/components/LinkPreview.svelte";
  import { getPublicStatus } from "#lib/remotes/status.remote.ts";

  import ClusterGrid from "./components/ClusterGrid.svelte";
  import DiscordStatus from "./components/DiscordStatus.svelte";
  import Incidents from "./components/Incidents.svelte";
  import ServerLookup from "./components/ServerLookup.svelte";
  import UptimeHistory from "./components/UptimeHistory.svelte";
  import { formatAgo, lookupServer, stateTones, toneFill, type Tone } from "./format.ts";

  const REFRESH_INTERVAL = 60_000;

  const query = getPublicStatus();
  const status = $derived(query.current ?? (await query));
  let now = $state(Date.now());
  let server = $state(page.url.searchParams.get("server") ?? "");

  const description = $derived(
    status.description ?? `Live status of ${status.name} and its recent incidents`,
  );
  const banner = $derived({ text: headline(status), tone: stateTones[status.state] });
  const lookup = $derived(lookupServer(server, status.clusters, status.totalShards));
  const online = $derived(status.clusters.filter(({ state }) => state === "OPERATIONAL"));
  const onlineShards = $derived(online.reduce((total, { shardIds }) => total + shardIds.length, 0));
  const discordTrouble = $derived(
    status.discord !== null &&
      (status.discord.incidents.length > 0 ||
        status.discord.components.some(({ state }) => state !== "OPERATIONAL")),
  );

  const icons: Record<Tone, typeof CircleCheckIcon> = {
    ok: CircleCheckIcon,
    warn: TriangleAlertIcon,
    down: CircleAlertIcon,
    info: WrenchIcon,
    none: CircleDashedIcon,
  };
  const BannerIcon = $derived(icons[banner.tone]);

  function headline({ state, clusters }: PublicStatus) {
    const count = (wanted: PublicCluster["state"]) =>
      clusters.filter((cluster) => cluster.state === wanted).length;
    const of = (amount: number) =>
      amount === clusters.length ? "all clusters" : `${amount} of ${clusters.length} clusters`;

    switch (state) {
      case "OPERATIONAL":
        return "All systems operational";
      case "DEGRADED":
        return `Recovering on ${of(count("DEGRADED"))}`;
      case "PARTIAL_OUTAGE":
        return `Partial outage: ${count("OUTAGE")} of ${clusters.length} clusters offline`;
      case "MAJOR_OUTAGE":
        return "Major outage";
      case "MAINTENANCE":
        return `Maintenance on ${of(count("MAINTENANCE"))}`;
      case "UNKNOWN":
        return "No clusters deployed yet";
    }
  }

  onMount(() => {
    const tick = setInterval(() => (now = Date.now()), 1_000);
    const refresh = setInterval(() => {
      query.refresh().catch(() => undefined);
    }, REFRESH_INTERVAL);

    return () => {
      clearInterval(tick);
      clearInterval(refresh);
    };
  });
</script>

<svelte:head>
  <title>{status.name} status</title>
  <meta name="description" content={description} />
</svelte:head>

<LinkPreview title={`${status.name} status`} {description} image={preview} color="#57f287" />

<main class="mx-auto flex max-w-[47.5rem] flex-col gap-14 px-5 pt-10 pb-12 sm:pt-16">
  <div class="flex flex-col gap-8">
    <header class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div class="flex min-w-0 items-center gap-3.5">
        {#if status.avatarUrl}
          <img
            class="size-11 shrink-0 rounded-container"
            src={status.avatarUrl}
            alt=""
            width="44"
            height="44"
          />
        {:else}
          <span
            class="flex size-11 shrink-0 items-center justify-center rounded-container preset-tonal-primary"
            aria-hidden="true"
          >
            <BotIcon class="size-6" />
          </span>
        {/if}
        <div class="min-w-0">
          <h1 class="truncate h4">{status.name}</h1>
          {#if status.description}
            <p class="text-sm text-surface-700-300">{status.description}</p>
          {/if}
        </div>
      </div>
      <p class="text-xs text-surface-600-400">
        Updated <time datetime={status.updatedAt}>{formatAgo(status.updatedAt, now)}</time>
      </p>
    </header>

    <div class="flex flex-col gap-3">
      <div
        class={["flex items-center gap-3 card px-5 py-4 font-bold", toneFill[banner.tone]]}
        role="status"
      >
        <BannerIcon class="size-elem-lg shrink-0" />
        {banner.text}
      </div>
      {#if discordTrouble}
        <p class="flex items-start gap-2 px-1 text-sm text-surface-700-300">
          <TriangleAlertIcon class="mt-0.5 size-4 shrink-0 text-warning-600-400" />
          <span>
            Discord reports issues on its side right now, so the bot can be slow even where it runs. <a
              class="anchor"
              href="#discord">Details</a
            >
          </span>
        </p>
      {/if}
    </div>
  </div>

  <UptimeHistory days={status.days} uptime={status.uptime} incidents={status.incidents} {now} />

  <section aria-labelledby="clusters">
    <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 id="clusters" class="flex items-center gap-1.5 h6">
        <ContainerIcon class="size-elem-lg text-primary-800-200" />
        Clusters
      </h2>
      <p class="text-xs text-surface-600-400">
        {online.length} of {status.clusters.length} online · {onlineShards} of {status.totalShards}
        shards
      </p>
    </div>

    {#if status.clusters.length === 0}
      <p
        class="mt-4 card border border-surface-200-800 preset-filled-surface-100-900 px-5 py-6 text-sm text-surface-700-300"
      >
        No clusters are running yet.
      </p>
    {:else}
      <div
        class="mt-4 flex flex-col gap-5 card border border-surface-200-800 preset-filled-surface-100-900 px-5 py-5 sm:px-6"
      >
        <div>
          <ServerLookup bind:value={server} result={lookup} />
        </div>
        <ClusterGrid clusters={status.clusters} highlighted={lookup.cluster?.id} />
      </div>
    {/if}
  </section>

  {#if status.discord !== null}
    <DiscordStatus discord={status.discord} />
  {/if}

  <Incidents incidents={status.incidents} {now} />

  <footer class="border-t border-surface-200-800 pt-6 text-center text-xs text-surface-600-400">
    Powered by
    <a
      class="anchor"
      href="https://github.com/HallMasterOrg/hallmaster"
      target="_blank"
      rel="noreferrer">HallMaster</a
    >
  </footer>
</main>
