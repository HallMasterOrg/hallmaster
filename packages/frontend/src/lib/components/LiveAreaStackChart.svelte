<script lang="ts">
  import type { AreaChartProps } from "layerchart";
  import { untrack } from "svelte";

  import type { SeriesPoint } from "#lib/utils/clusterSeries.ts";

  import AreaStackChart, { type AreaStackChartColor } from "./AreaStackChart.svelte";

  interface Props extends Omit<
    AreaChartProps<SeriesPoint>,
    "data" | "xDomain" | "seriesLayout" | "series"
  > {
    value?: Record<string, SeriesPoint>;
    history?: Record<string, SeriesPoint[]>;
    color?: AreaStackChartColor;
  }

  const WINDOW_MILLISECONDS = 2 * 60_000;

  let { value, history = {}, color = "primary", ...props }: Props = $props();

  let live = $state.raw<Record<string, SeriesPoint[]>>({});
  let end = $state.raw(new Date());
  let liveStart = $derived(
    new Date(
      Math.min(+end, ...Object.values(live).flatMap(([first]) => (first ? [+first.date] : []))),
    ),
  );
  let start = $derived(new Date(end.getTime() - WINDOW_MILLISECONDS));

  let data = $derived(
    Object.fromEntries(
      [...new Set([...Object.keys(history), ...Object.keys(live)])]
        .sort()
        .map((key) => [key, visible(beforeLive(key).concat(live[key] ?? []), start)] as const)
        .filter(([, points]) => points.length > 0),
    ),
  );

  let xDomain = $derived([
    new Date(Math.min(...[start, ...Object.values(data).map(([first]) => first.date)].map(Number))),
    end,
  ]);

  function beforeLive(key: string) {
    return (history[key] ?? []).filter(({ date }) => date < liveStart);
  }

  function visible(points: SeriesPoint[], since: Date) {
    const index = points.findIndex(({ date }) => date >= since);

    return index === -1 ? [] : points.slice(Math.max(0, index - 1));
  }

  $effect(() => {
    if (!value) return;

    const previous = untrack(() => live);
    end = Object.values(value)[0]?.date ?? new Date();
    live = Object.fromEntries(
      [...new Set([...Object.keys(previous), ...Object.keys(value)])].map((key) => [
        key,
        visible(
          (previous[key] ?? []).concat(value[key] ?? []),
          untrack(() => start),
        ),
      ]),
    );
  });
</script>

<AreaStackChart {...props} {data} {xDomain} {color} />
