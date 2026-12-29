import { command, query } from "$app/server";
import {
  ClusterIdSchema,
  ClusterStatsHistoryRangeSchema,
  SseIntervalQuerySchema,
  type Cluster,
  type ClustersStats,
} from "@hallmaster/backend/schemas";

import {
  api,
  loginRequired,
  unwrap,
  unwrapEvents,
  fallbackOn401,
  type Overrides,
} from "#lib/server/api.ts";

type ClusterAction = "start" | "stop" | "restart";

function postAction(id: Cluster["id"], action: ClusterAction, overrides?: Overrides<never>) {
  return unwrap(
    api().clusters[":id"][":action{(?:start|stop|restart)}"].$post({
      param: { id: String(id), action },
    }),
    overrides,
  );
}

async function postActionAndRefresh(id: Cluster["id"], action: ClusterAction) {
  await postAction(id, action);
  await getClusters().refresh();
}

async function clustersBatchAction(ids: Cluster["id"][], action: ClusterAction) {
  const results = await Promise.allSettled(ids.map((id) => postAction(id, action, loginRequired)));

  // query.batch resolves each id through this function: the error of its own call fails it alone.
  return (_: Cluster["id"], index: number) => {
    const result = results[index];
    if (result.status === "rejected") {
      throw result.reason;
    }
  };
}

export const startCluster = command(
  ClusterIdSchema,
  async (id) => await postActionAndRefresh(id, "start"),
);

export const restartCluster = command(
  ClusterIdSchema,
  async (id) => await postActionAndRefresh(id, "restart"),
);

export const stopCluster = command(
  ClusterIdSchema,
  async (id) => await postActionAndRefresh(id, "stop"),
);

export const getClusters = query(async () => {
  const clusters = await unwrap(api().clusters.$get(), loginRequired);

  return clusters.sort((a, b) => a.id - b.id);
});

export const getOutdatedClusters = query(async () =>
  unwrap(api().clusters.outdated.$get(), fallbackOn401<Cluster["id"][]>([])),
);

export const getClustersStatsHistory = query(ClusterStatsHistoryRangeSchema, async (range) =>
  unwrap(api().clusters.stats.history.$get({ query: { range } }), fallbackOn401(null)),
);

export const getClustersLive = query.live(async function* () {
  const stream = await unwrapEvents(api().clusters.sse.$get({ query: {} }));

  for await (const chunk of stream.values()) {
    yield (JSON.parse(chunk.data) as Cluster[]).sort((a, b) => a.id - b.id);
  }
});

export const getClustersStatsLive = query.live(
  SseIntervalQuerySchema,
  async function* ({ interval }) {
    const stream = await unwrapEvents(
      api().clusters.stats.sse.$get({ query: { interval: String(interval) } }),
    );

    for await (const chunk of stream.values()) {
      yield { stats: JSON.parse(chunk.data) as ClustersStats, date: new Date() };
    }
  },
);

export const startClusters = query.batch(
  "unchecked",
  async (ids: Cluster["id"][]) => await clustersBatchAction(ids, "start"),
);

export const restartClusters = query.batch(
  "unchecked",
  async (ids: Cluster["id"][]) => await clustersBatchAction(ids, "restart"),
);

export const stopClusters = query.batch(
  "unchecked",
  async (ids: Cluster["id"][]) => await clustersBatchAction(ids, "stop"),
);
