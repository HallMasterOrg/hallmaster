<script lang="ts">
  import { curveMonotoneX } from "d3-shape";
  import { AreaChart, LineChart } from "layerchart";

  type Point = { date: Date; value: number };

  interface Props {
    series: { label: string; color: string; data: Point[] }[];
    stacked?: boolean;
    format: (value: number) => string;
  }

  let { series, stacked = false, format }: Props = $props();

  let chartSeries = $derived(
    series.map(({ label, color, data }) => ({ key: label, label, color, data })),
  );
  let empty = $derived(series.every(({ data }) => data.length < 2));
  let legend = $derived(series.length > 1);
  let padding = $derived({ top: 4, left: 48, bottom: legend ? 32 : 4, right: 4 });

  let tooltip = $derived({
    root: { class: "preset-filled-surface-100-900!" },
    header: { format: (date: Date) => date.toLocaleTimeString() },
    item: { format },
  });
</script>

{#if empty}
  <p class="m-auto text-sm text-surface-500">Waiting for a few readings</p>
{:else if stacked}
  <AreaChart
    x="date"
    y="value"
    grid={false}
    axis="y"
    {legend}
    {padding}
    seriesLayout="stack"
    series={chartSeries}
    props={{
      area: { curve: curveMonotoneX, fillOpacity: 0.5 },
      yAxis: { format, ticks: 3 },
      tooltip,
    }}
  />
{:else}
  <LineChart
    x="date"
    y="value"
    grid={false}
    axis="y"
    {legend}
    {padding}
    series={chartSeries}
    props={{
      spline: { curve: curveMonotoneX, strokeWidth: 2 },
      yAxis: { format, ticks: 3 },
      tooltip,
    }}
  />
{/if}
