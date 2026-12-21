<script lang="ts">
  import type { ProxyStatsPoint } from "@hallmaster/backend/schemas";
  import {
    ClockIcon,
    GaugeIcon,
    HourglassIcon,
    ShieldAlertIcon,
    TimerIcon,
    TrafficConeIcon,
  } from "@lucide/svelte";

  import Widget from "#lib/components/Widget.svelte";
  import { getProxy, getProxyStats } from "#lib/remotes/proxy.remote.ts";
  import formatDuration from "#lib/utils/formatDuration.ts";

  import ProxyChart from "./ProxyChart.svelte";

  const stats = getProxyStats();

  let { current, series, intervalSeconds } = $derived(await stats);
  let { enabled, state } = $derived(await getProxy());

  $effect(() => {
    const interval = setInterval(() => stats.refresh(), intervalSeconds * 1_000);

    return () => clearInterval(interval);
  });

  const levels = {
    normal: {
      label: "Low",
      class: "text-success-600-400",
      bar: "bg-success-500",
      advice: undefined,
    },
    warning: {
      label: "Rising",
      class: "text-warning-600-400",
      bar: "bg-warning-500",
      advice: "Check the refused requests in the routes below",
    },
    slowdown: {
      label: "High",
      class: "text-warning-600-400",
      bar: "bg-warning-500",
      advice: "The proxy slows down the routes that keep failing",
    },
    stopped: {
      label: "Critical",
      class: "text-error-600-400",
      bar: "bg-error-500",
      advice: "The proxy holds the requests until the risk goes down",
    },
  };

  const statusColors: Record<string, string> = {
    "2xx": "bg-success-500",
    "4xx": "bg-warning-500",
    "5xx": "bg-error-500",
  };
  const statusColor = (status: string) => statusColors[status] ?? "bg-surface-400-600";

  const number = new Intl.NumberFormat();
  const precise = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
  const milliseconds = (value: number) =>
    value >= 1_000 ? `${precise.format(value / 1_000)} s` : `${precise.format(value)} ms`;
  const perSecond = (value: number) => `${number.format(value)}/s`;
  const count = (value: number) => number.format(Math.round(value));
  const shortVersion = (version: string) =>
    /^[0-9a-f]{40}$/.test(version) ? version.slice(0, 7) : version;

  function points(measure: (point: ProxyStatsPoint) => number | null) {
    return series.flatMap((point) => {
      const value = measure(point);
      return value === null ? [] : [{ date: new Date(point.at), value }];
    });
  }

  function total(measure: (point: ProxyStatsPoint) => number) {
    return series.reduce((sum, point) => sum + measure(point), 0);
  }

  let rate = $derived(series.at(-1)?.requestsPerSecond ?? 0);
  let discordLimited = $derived(total(({ discordRateLimited }) => discordRateLimited));
  let answered = $derived(total(({ proxyRateLimited, rejected }) => proxyRateLimited + rejected));
  let level = $derived(current ? levels[current.invalid.level] : levels.normal);
  let invalidShare = $derived(current ? current.invalid.window / current.invalid.limit : 0);
  let responses = $derived(
    current ? Object.entries(current.statuses).filter(([, value]) => value > 0) : [],
  );
  let responsesTotal = $derived(responses.reduce((sum, [, value]) => sum + value, 0));
</script>

{#snippet tile(label: string, value: string, detail?: string, valueClass?: string)}
  <div class="flex flex-col gap-0.5 rounded-container bg-surface-100-900 p-3">
    <p class="text-xs text-surface-700-300">{label}</p>
    <p class={["text-xl font-bold tabular-nums", valueClass]}>{value}</p>
    {#if detail}
      <p class="text-xs wrap-anywhere text-surface-700-300 tabular-nums">{detail}</p>
    {/if}
  </div>
{/snippet}

{#if current === null}
  <p class="rounded-container bg-surface-100-900 p-6 text-center text-sm text-surface-700-300">
    {#if !enabled && state === "MISSING"}
      Turn the proxy on to see what goes through it
    {:else}
      No figures yet, the proxy reports every {intervalSeconds} seconds once it runs
    {/if}
  </p>
{:else}
  <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
    {@render tile(
      "Requests",
      perSecond(rate),
      `${count(current.requests)} since start · ${count(current.inFlight)} in flight`,
    )}
    {@render tile(
      "429 from Discord",
      count(discordLimited),
      `last hour · ${count(current.rateLimited.global)} global since start`,
      discordLimited > 0 ? "text-warning-600-400" : undefined,
    )}
    {@render tile(
      "Answered locally",
      count(answered),
      `last hour · waits over ${formatDuration(current.maxWaitMs)} and guards`,
    )}
    {@render tile(
      "Waiting",
      count(current.waiting),
      `${count(current.buckets.tracked)} buckets · ${count(current.globalLimit)}/s global`,
    )}
    {@render tile(
      "Queue wait",
      current.queueP50Ms === null ? "–" : milliseconds(current.queueP50Ms),
      current.queueP99Ms === null ? "p50" : `p50 · p99 ${milliseconds(current.queueP99Ms)}`,
    )}
    {@render tile(
      "Discord latency",
      current.upstreamP50Ms === null ? "–" : milliseconds(current.upstreamP50Ms),
      current.upstreamP99Ms === null ? "p50" : `p50 · p99 ${milliseconds(current.upstreamP99Ms)}`,
    )}
    {@render tile(
      "Upstream errors",
      count(current.upstreamErrors),
      "timeouts and unreachable Discord",
      current.upstreamErrors > 0 ? "text-error-600-400" : undefined,
    )}
    {@render tile(
      "Uptime",
      formatDuration(current.uptimeSeconds * 1_000),
      `version ${shortVersion(current.version)}`,
    )}
  </div>

  <div class="flex flex-col gap-2 rounded-container bg-surface-100-900 p-3">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <p class="flex items-center gap-1.5 text-sm font-bold">
        <ShieldAlertIcon class="size-elem-sm text-surface-700-300" />
        Ban risk
        <span class="text-xs font-normal text-surface-700-300 tabular-nums">
          {count(current.invalid.window)} request{current.invalid.window === 1 ? "" : "s"} refused by
          Discord in the last {formatDuration(current.invalid.windowSeconds * 1_000)}
        </span>
      </p>
      <p class={["text-sm", level.class]}>{level.label}</p>
    </div>
    <div
      class="h-2 overflow-hidden rounded-full bg-surface-200-800"
      role="meter"
      aria-label="Ban risk"
      aria-valuetext={level.label}
      aria-valuemin={0}
      aria-valuemax={current.invalid.limit}
      aria-valuenow={current.invalid.window}
    >
      <div
        class={["h-full rounded-full", level.bar]}
        style:width={`${Math.min(invalidShare, 1) * 100}%`}
      ></div>
    </div>
    {#if level.advice}
      <p class="text-xs text-surface-700-300">{level.advice}</p>
    {/if}
  </div>

  <div
    class={[
      "grid grid-cols-1 gap-4 lg:grid-cols-2",
      "*:border *:border-surface-200-800 *:bg-surface-100-900",
    ]}
  >
    <Widget icon={GaugeIcon} title="Requests" value={perSecond(rate)}>
      <ProxyChart
        format={perSecond}
        series={[
          {
            label: "Requests",
            color: "var(--color-primary-500)",
            data: points(({ requestsPerSecond }) => requestsPerSecond),
          },
        ]}
      />
    </Widget>

    <Widget
      icon={TrafficConeIcon}
      title="Rate limited"
      value={`${count(discordLimited)} by Discord`}
    >
      <ProxyChart
        stacked
        format={count}
        series={[
          {
            label: "Discord",
            color: "var(--color-primary-500)",
            data: points(({ discordRateLimited }) => discordRateLimited),
          },
          {
            label: "Proxy",
            color: "var(--color-secondary-500)",
            data: points(({ proxyRateLimited }) => proxyRateLimited),
          },
          {
            label: "Guards",
            color: "var(--color-tertiary-500)",
            data: points(({ rejected }) => rejected),
          },
        ]}
      />
    </Widget>

    <Widget icon={TimerIcon} title="Discord latency" value="p50 · p99">
      <ProxyChart
        format={milliseconds}
        series={[
          {
            label: "p50",
            color: "var(--color-primary-300)",
            data: points(({ upstreamP50Ms }) => upstreamP50Ms),
          },
          {
            label: "p99",
            color: "var(--color-primary-700)",
            data: points(({ upstreamP99Ms }) => upstreamP99Ms),
          },
        ]}
      />
    </Widget>

    <Widget icon={HourglassIcon} title="Queue wait" value="p50 · p99">
      <ProxyChart
        format={milliseconds}
        series={[
          {
            label: "p50",
            color: "var(--color-secondary-300)",
            data: points(({ queueP50Ms }) => queueP50Ms),
          },
          {
            label: "p99",
            color: "var(--color-secondary-700)",
            data: points(({ queueP99Ms }) => queueP99Ms),
          },
        ]}
      />
    </Widget>
  </div>

  {#if responsesTotal > 0}
    <div class="flex flex-col gap-2 rounded-container bg-surface-100-900 p-3">
      <p class="text-sm font-bold">Responses</p>
      <div class="flex h-3 gap-0.5 overflow-hidden rounded-full">
        {#each responses as [status, value] (status)}
          <div
            class={statusColor(status)}
            style:width={`${(value / responsesTotal) * 100}%`}
            title={`${status}: ${count(value)}`}
          ></div>
        {/each}
      </div>
      <ul class="flex flex-wrap gap-x-4 text-xs text-surface-700-300 tabular-nums">
        {#each responses as [status, value] (status)}
          <li class="flex items-center gap-1.5">
            <span class={["size-2 rounded-full", statusColor(status)]}></span>
            {status}
            <span class="text-surface-950-50">{count(value)}</span>
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  <div class="overflow-x-auto rounded-container border border-surface-200-800">
    <table class="table text-xs">
      <caption class="p-2 text-left text-sm font-bold text-surface-950-50">Busiest routes</caption>
      <thead>
        <tr>
          <th>Route</th>
          <th class="text-right">Requests</th>
          <th class="text-right">429</th>
          <th class="text-right">Refused</th>
          <th class="text-right">Blocked</th>
          <th class="text-right">Errors</th>
          <th class="text-right">Avg wait</th>
        </tr>
      </thead>
      <tbody>
        {#each current.routes as route (route.route)}
          <tr>
            <td class="font-mono">{route.route}</td>
            <td class="text-right tabular-nums">{count(route.requests)}</td>
            <td class="text-right tabular-nums">{count(route.rateLimited)}</td>
            <td class="text-right tabular-nums">{count(route.invalid)}</td>
            <td class="text-right tabular-nums">{count(route.blocked)}</td>
            <td class="text-right tabular-nums">{count(route.errors)}</td>
            <td class="text-right tabular-nums">{milliseconds(route.avgWaitedMs)}</td>
          </tr>
        {:else}
          <tr>
            <td colspan="7" class="text-center text-surface-700-300">No request yet</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>

  {#if current.buckets.saturated.length > 0}
    <div class="overflow-x-auto rounded-container border border-surface-200-800">
      <table class="table text-xs">
        <caption class="p-2 text-left text-sm font-bold text-surface-950-50">
          <span class="flex items-center gap-1.5">
            <ClockIcon class="size-elem-sm text-surface-700-300" />
            Buckets out of requests
          </span>
        </caption>
        <thead>
          <tr>
            <th>Route</th>
            <th>Major</th>
            <th class="text-right">Waiting</th>
            <th class="text-right">Limit</th>
            <th class="text-right">Resets in</th>
          </tr>
        </thead>
        <tbody>
          {#each current.buckets.saturated as bucket (`${bucket.route} ${bucket.major}`)}
            <tr>
              <td class="font-mono">{bucket.route}</td>
              <td class="font-mono">{bucket.major || "–"}</td>
              <td class="text-right tabular-nums">{count(bucket.waiters)}</td>
              <td class="text-right tabular-nums">{count(bucket.limit)}</td>
              <td class="text-right tabular-nums">{milliseconds(bucket.resetInMs)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
{/if}
