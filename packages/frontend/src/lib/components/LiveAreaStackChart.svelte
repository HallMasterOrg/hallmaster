<script lang="ts" generics="T extends { date: Date } = any">
  import type { AreaChartProps } from "layerchart";
  import { untrack } from "svelte";

  import AreaStackChart, { type AreaStackChartColor } from "./AreaStackChart.svelte";

  interface Props extends Omit<AreaChartProps<T>, "data" | "xDomain" | "seriesLayout" | "series"> {
    value?: Record<string, T>;
    history?: Record<string, T[]>;
    color?: AreaStackChartColor;
  }

  const WINDOW_MILLISECONDS = 5 * 60_000;

  let { value, history = {}, color = "primary", ...props }: Props = $props();

  let live = $state.raw<Record<string, T[]>>({});
  let end = $state.raw(new Date());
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
    const first = live[key]?.[0];

    return (history[key] ?? []).filter(({ date }) => date < (first?.date ?? end));
  }

  function visible(points: T[], since: Date) {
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
