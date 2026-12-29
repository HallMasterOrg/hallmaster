import { setTimeout as sleep } from "node:timers/promises";

import type { Cluster, ClusterLog, ClusterStats } from "@hallmaster/backend/schemas";
import { isHttpError } from "@sveltejs/kit";

import type { ClusterFeedEvent } from "#lib/utils/ClusterFeed.svelte.ts";

import { api, unwrap, unwrapEvents } from "./api.ts";

export type FollowedCluster = { id: Cluster["id"]; logsSince?: string };

const RETRY_MILLISECONDS = 2_000;
const BATCH_MILLISECONDS = 500;
const KEEP_ALIVE_MILLISECONDS = 30_000;

async function* followLogs(
  { id, logsSince }: FollowedCluster,
  signal: AbortSignal,
): AsyncGenerator<ClusterFeedEvent> {
  const param = { id: String(id) };
  const events = await unwrapEvents(
    api().clusters[":id"].logs.sse.$get({ param }, { init: { signal } }),
  );
  const logs = await unwrap(
    api().clusters[":id"].logs.$get({ param, query: { since: logsSince } }, { init: { signal } }),
  );
  yield { id, type: "logs", logs };

  for await (const { data } of events.values()) {
    yield { id, type: "logs", logs: [JSON.parse(data) as ClusterLog] };
  }
}

async function* followStats(
  { id }: FollowedCluster,
  signal: AbortSignal,
): AsyncGenerator<ClusterFeedEvent> {
  const events = await unwrapEvents(
    api().clusters[":id"].stats.sse.$get({ param: { id: String(id) } }, { init: { signal } }),
  );

  for await (const { data } of events.values()) {
    yield { id, type: "stats", stats: JSON.parse(data) as ClusterStats };
  }
}

async function forward(
  follow: typeof followLogs | typeof followStats,
  cluster: FollowedCluster,
  signal: AbortSignal,
  send: (event: ClusterFeedEvent) => void,
  expire: () => void,
) {
  while (!signal.aborted) {
    try {
      for await (const event of follow(cluster, signal)) send(event);
    } catch (error) {
      if (signal.aborted || isHttpError(error, 404)) return;
      if (isHttpError(error, 401)) return expire();
      if (!isHttpError(error)) console.error(error);
    }

    await sleep(RETRY_MILLISECONDS, undefined, { signal }).catch(() => undefined);
  }
}

export default function clusterFeed(clusters: FollowedCluster[]) {
  const controller = new AbortController();
  const { signal } = controller;

  return new ReadableStream<string>({
    start(stream) {
      let batch: ClusterFeedEvent[] = [];
      const flush = setInterval(() => {
        if (batch.length === 0) return;
        stream.enqueue(`data: ${JSON.stringify(batch)}\n\n`);
        batch = [];
      }, BATCH_MILLISECONDS);
      const keepAlive = setInterval(
        () => stream.enqueue(": keep-alive\n\n"),
        KEEP_ALIVE_MILLISECONDS,
      );
      signal.addEventListener("abort", () => {
        clearInterval(flush);
        clearInterval(keepAlive);
      });

      const send = (event: ClusterFeedEvent) => batch.push(event);
      const expire = () => {
        controller.abort();
        stream.enqueue("event: expired\ndata: {}\n\n");
        stream.close();
      };

      for (const cluster of clusters) {
        void forward(followLogs, cluster, signal, send, expire);
        void forward(followStats, cluster, signal, send, expire);
      }
    },
    cancel() {
      controller.abort();
    },
  }).pipeThrough(new TextEncoderStream());
}
