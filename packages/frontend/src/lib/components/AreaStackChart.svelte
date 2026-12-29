<script lang="ts" module>
  const shades = [800, 700, 600, 500, 400, 300, 200, 100] as const;
  const colors = [
    "primary",
    "secondary",
    "tertiary",
    "success",
    "warning",
    "error",
    "surface",
  ] as const;

  export type AreaStackChartColor = (typeof colors)[number];
</script>

<script lang="ts">
  import { curveMonotoneX } from "d3-shape";
  import { merge } from "es-toolkit/object";
  import { AreaChart, type AreaChartProps } from "layerchart";

  import { alignSeries, type SeriesPoint } from "#lib/utils/clusterSeries.ts";

  interface Props extends Omit<AreaChartProps<SeriesPoint>, "data" | "seriesLayout" | "series"> {
    data?: Record<string, SeriesPoint[]>;
    color?: AreaStackChartColor;
  }

  let { data, color = "primary", ...props }: Props = $props();
</script>

<AreaChart
  grid={false}
  {...props}
  seriesLayout="stack"
  series={Object.entries(alignSeries(data ?? {})).map(([key, values], index) => ({
    key,
    data: values,
    color: `var(--color-${color}-${shades[index % (shades.length - 1)]})`,
  }))}
  props={merge<
    NonNullable<AreaChartProps<SeriesPoint>["props"]>,
    NonNullable<AreaChartProps<SeriesPoint>["props"]>
  >(
    {
      area: { curve: curveMonotoneX },
      tooltip: {
        root: { class: "preset-filled-surface-100-900!" },
        header: {
          format: (x) => new Date(x).toLocaleTimeString(),
        },
      },
    },
    props.props ?? {},
  )}
/>
