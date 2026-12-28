import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import { streamSSE } from "hono/streaming";

import activity from "#middlewares/activity.middleware";
import authMiddlewares, { adminOnly, type AuthEnv } from "#middlewares/auth.middlware";
import validator from "#middlewares/validator.middleware";
import {
  ClusterActionParamSchema,
  ClusterIdActionParamSchema,
  ClusterIdParamSchema,
  ClusterLogSchema,
  ClusterLogsQuerySchema,
  ClusterLogsSchema,
  ClustersBulkActionResultSchema,
  ClusterSchema,
  ClustersSchema,
  ClustersStatsHistorySchema,
  ClustersStatsSchema,
  ClusterStatsHistoryQuerySchema,
  ClusterStatsSchema,
  OutdatedClustersSchema,
  SseIntervalQuerySchema,
  UpdateClustersSchema,
} from "#schemas/cluster.schema";
import { ApiErrorSchema } from "#schemas/error.schema";
import ClusterService from "#services/cluster.service";
import DeploymentService from "#services/deployment.service";
import MetricsService from "#services/metrics.service";

const tags = ["Clusters"];

const clusterController = new Hono<AuthEnv>()
  .use(...authMiddlewares)
  .get(
    "/",
    describeRoute({
      tags,
      description: "Get clusters",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(ClustersSchema) },
          },
        },
      },
    }),
    async (c) => {
      const clusters = await ClusterService.getAll();

      return c.json(clusters, 200);
    },
  )
  .put(
    "/",
    describeRoute({
      tags,
      description:
        "Replace the cluster layout, then start the clusters one by one in the background, each once the previous one is ready",
      responses: {
        202: {
          description: "Layout saved, the clusters are starting",
          content: {
            "application/json": { schema: resolver(ClustersSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              examples: {
                "Bot not found": { value: { message: "Bot not found" } },
                "Container image not found": { value: { message: "Container image not found" } },
              },
            },
          },
        },
        409: {
          description: "Another operation is running on the clusters",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: {
                message: "Another operation is running on the clusters, retry once it is done",
              },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Docker Engine API returned an unexpected response" },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("clusters.layout"),
    validator("json", UpdateClustersSchema),
    async (c) => {
      const layout = c.req.valid("json");
      const clusters = await ClusterService.updateAll(layout);
      c.set("activity", {
        details: {
          clusters: layout.length,
          shards: layout.reduce((total, { shardIds }) => total + shardIds.length, 0),
        },
      });

      return c.json(clusters, 202);
    },
  )
  .post(
    "/redeploy",
    describeRoute({
      tags,
      description:
        "Replace the clusters one by one in the background with the saved token, image and environment variables. A cluster that is not ready brings every cluster back to the previous version.",
      responses: {
        202: {
          description: "Redeploy started",
          content: {
            "application/json": { schema: resolver(ClustersSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              examples: {
                "Bot not found": { value: { message: "Bot not found" } },
                "Container image not found": { value: { message: "Container image not found" } },
              },
            },
          },
        },
        409: {
          description: "Another operation is running on the clusters",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: {
                message: "Another operation is running on the clusters, retry once it is done",
              },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("clusters.redeploy"),
    async (c) => {
      const clusters = await DeploymentService.redeploy(c.get("user"));

      return c.json(clusters, 202);
    },
  )
  .get(
    "/sse",
    describeRoute({
      tags,
      description: "Steam clusters",
      responses: {
        200: {
          description: "Server-Sent Events listing clusters",
          content: {
            "text/event-stream": { schema: resolver(ClustersSchema) },
          },
        },
      },
    }),
    validator("query", SseIntervalQuerySchema),
    (c) => {
      const query = c.req.valid("query");

      return streamSSE(c, async (stream) => {
        while (!stream.aborted) {
          const clusters = await ClusterService.getAll();

          await stream.writeSSE({
            data: JSON.stringify(clusters),
          });

          await stream.sleep(query.interval * 1000);
        }
      });
    },
  )
  .get(
    "/outdated",
    describeRoute({
      tags,
      description: "List the clusters that need a redeploy to get the saved settings",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(OutdatedClustersSchema) },
          },
        },
      },
    }),
    async (c) => {
      const outdated = await ClusterService.getOutdated();

      return c.json(outdated, 200);
    },
  )
  .get(
    "/stats/history",
    describeRoute({
      tags,
      description: "Get the stats history of every cluster, averaged over regular periods",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(ClustersStatsHistorySchema) },
          },
        },
      },
    }),
    validator("query", ClusterStatsHistoryQuerySchema),
    async (c) => {
      const { range } = c.req.valid("query");
      const history = await MetricsService.history(range);

      return c.json(history, 200);
    },
  )
  .get(
    "/stats/sse",
    describeRoute({
      tags,
      description: "Stream clusters stats",
      responses: {
        200: {
          description: "Server-Sent Events listing clusters stats",
          content: {
            "text/event-stream": { schema: resolver(ClustersStatsSchema) },
          },
        },
      },
    }),
    validator("query", SseIntervalQuerySchema),
    (c) => {
      const query = c.req.valid("query");

      return streamSSE(c, async (stream) => {
        while (!stream.aborted) {
          const stats = await ClusterService.getAllStats();

          await stream.writeSSE({
            data: JSON.stringify(stats),
          });

          await stream.sleep(query.interval * 1000);
        }
      });
    },
  )
  .post(
    "/:action{(?:start|stop|restart)}",
    describeRoute({
      tags,
      description:
        "Start, stop or restart every cluster (clusters already in the requested state are ignored)",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(ClustersBulkActionResultSchema) },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity(["clusters.start", "clusters.stop", "clusters.restart"]),
    validator("param", ClusterActionParamSchema),
    async (c) => {
      const param = c.req.valid("param");
      const result = await ClusterService.runActionOnAll(param.action);
      c.set("activity", {
        action: `clusters.${param.action}`,
        details: { clusters: result.succeeded, failed: result.failed.map(({ id }) => id) },
      });

      return c.json(result, 200);
    },
  )
  .get(
    "/:id",
    describeRoute({
      tags,
      description: "Get a cluster",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(ClusterSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Cluster not found" },
            },
          },
        },
      },
    }),
    validator("param", ClusterIdParamSchema),
    async (c) => {
      const param = c.req.valid("param");
      const cluster = await ClusterService.get(param.id);

      return c.json(cluster, 200);
    },
  )
  .delete(
    "/:id",
    describeRoute({
      tags,
      description: "Delete a cluster",
      responses: {
        200: {
          description: "Deleted cluster",
          content: {
            "application/json": { schema: resolver(ClusterSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Cluster not found" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Docker Engine API returned an unexpected response" },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity("cluster.remove"),
    validator("param", ClusterIdParamSchema),
    async (c) => {
      const param = c.req.valid("param");
      const cluster = await ClusterService.remove(param.id);
      c.set("activity", { target: { id: param.id } });

      return c.json(cluster, 200);
    },
  )
  .get(
    "/:id/logs",
    describeRoute({
      tags,
      description: "Get a cluster logs",
      responses: {
        200: {
          description: "Logs of the cluster",
          content: {
            "application/json": { schema: resolver(ClusterLogsSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Cluster not found" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Docker Engine API returned an unexpected response" },
            },
          },
        },
      },
    }),
    validator("param", ClusterIdParamSchema),
    validator("query", ClusterLogsQuerySchema),
    async (c) => {
      const param = c.req.valid("param");
      const query = c.req.valid("query");

      const logs = await ClusterService.logs(param.id, query);

      return c.json(logs, 200);
    },
  )
  .get(
    "/:id/logs/sse",
    describeRoute({
      tags,
      description: "Stream the logs of a cluster, across its restarts and deployments",
      responses: {
        200: {
          description: "Server-Sent Events with cluster logs",
          content: {
            "text/event-stream": { schema: resolver(ClusterLogSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Cluster not found" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Docker Engine API returned an unexpected response" },
            },
          },
        },
      },
    }),
    validator("param", ClusterIdParamSchema),
    async (c) => {
      const param = c.req.valid("param");
      const controller = new AbortController();
      const logs = await ClusterService.streamLogs(param.id, controller.signal);

      return streamSSE(c, async (stream) => {
        stream.onAbort(() => {
          controller.abort();
        });

        try {
          for await (const log of logs) {
            await stream.writeSSE({ data: JSON.stringify(log) });
          }
        } catch (error) {
          if (!stream.aborted) {
            throw error;
          }
        }
      });
    },
  )
  .get(
    "/:id/stats",
    describeRoute({
      tags,
      description: "Get cluster stats",
      responses: {
        200: {
          description: "Cluster stats",
          content: {
            "application/json": { schema: resolver(ClusterStatsSchema) },
          },
        },
        400: {
          description: "Bad Request",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Cluster 0 is not running" },
            },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Cluster not found" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Docker Engine API returned an unexpected response" },
            },
          },
        },
      },
    }),
    validator("param", ClusterIdParamSchema),
    async (c) => {
      const param = c.req.valid("param");
      const stats = await ClusterService.stats(param.id);

      return c.json(stats, 200);
    },
  )
  .get(
    "/:id/stats/sse",
    describeRoute({
      tags,
      description: "Stream cluster stats",
      responses: {
        200: {
          description: "Server-Sent Events with cluster stats",
          content: {
            "text/event-stream": { schema: resolver(ClusterStatsSchema) },
          },
        },
        400: {
          description: "Bad Request",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Cluster 0 is not running" },
            },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Cluster not found" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Docker Engine API returned an unexpected response" },
            },
          },
        },
      },
    }),
    validator("param", ClusterIdParamSchema),
    async (c) => {
      const param = c.req.valid("param");
      const stats = await ClusterService.streamStats(param.id);

      return streamSSE(c, async (stream) => {
        stream.onAbort(() => {
          stats.destroy();
        });

        try {
          for await (const sample of stats) {
            await stream.writeSSE({ data: JSON.stringify(sample) });
          }
        } catch (error) {
          if (!stream.aborted) {
            throw error;
          }
        }
      });
    },
  )
  .post(
    "/:id/:action{(?:start|stop|restart)}",
    describeRoute({
      tags,
      description: "Start, stop or restart a cluster",
      responses: {
        200: {
          description: "OK",
          content: {
            "application/json": { schema: resolver(ClusterSchema) },
          },
        },
        404: {
          description: "Not Found",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Cluster not found" },
            },
          },
        },
        424: {
          description: "Failed Dependency",
          content: {
            "application/json": {
              schema: resolver(ApiErrorSchema),
              example: { message: "Docker Engine API returned an unexpected response" },
            },
          },
        },
      },
    }),
    ...adminOnly,
    ...activity(["cluster.start", "cluster.stop", "cluster.restart"]),
    validator("param", ClusterIdActionParamSchema),
    async (c) => {
      const param = c.req.valid("param");
      const cluster = await ClusterService.runAction(param.id, param.action);
      c.set("activity", { action: `cluster.${param.action}`, target: { id: param.id } });

      return c.json(cluster, 200);
    },
  );

export default clusterController;
