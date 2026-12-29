import { ClusterIdSchema, ClusterLogsQuerySchema } from "@hallmaster/backend/schemas";
import { error } from "@sveltejs/kit";

import clusterFeed from "#lib/server/clusterFeed.ts";

import type { RequestHandler } from "./$types";

function followedCluster([key, value]: [string, string]) {
  const id = ClusterIdSchema.safeParse(key);
  const logsSince = value || undefined;
  if (!id.success || !ClusterLogsQuerySchema.safeParse({ since: logsSince }).success) {
    error(400, "Expected cluster IDs with the date of their last known log");
  }

  return { id: id.data, logsSince };
}

export const GET: RequestHandler = ({ url }) => {
  const clusters = [...url.searchParams].map(followedCluster);
  if (clusters.length === 0) {
    error(400, "Expected at least one cluster ID");
  }

  return new Response(clusterFeed(clusters), {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "private, no-store" },
  });
};
