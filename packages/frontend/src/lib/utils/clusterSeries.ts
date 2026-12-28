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
