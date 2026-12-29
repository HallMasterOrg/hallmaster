import type { ClustersStatsHistory, ClusterStatsPoint } from "@hallmaster/backend/schemas";

export type SeriesPoint = { date: Date; value: number };

export const clusterLabel = (id: string) => `Cluster ${id.padStart(2, "0")}`;

export default function clusterSeries(
  history: ClustersStatsHistory | null,
  measure: (point: ClusterStatsPoint) => number,
): Record<string, SeriesPoint[]> {
  return Object.fromEntries(
    Object.entries(history?.clusters ?? {}).map(([id, points]) => [
      clusterLabel(id),
      points.map((point) => ({ date: new Date(point.at), value: measure(point) })),
    ]),
  );
}

export function alignSeries(series: Record<string, SeriesPoint[]>): Record<string, SeriesPoint[]> {
  const times = new Set(Object.values(series).flatMap((points) => points.map(({ date }) => +date)));
  const dates = [...times].sort((a, b) => a - b);

  return Object.fromEntries(
    Object.entries(series).map(([key, points]) => {
      const values = new Map(points.map(({ date, value }) => [+date, value]));

      return [key, dates.map((time) => ({ date: new Date(time), value: values.get(time) ?? 0 }))];
    }),
  );
}
