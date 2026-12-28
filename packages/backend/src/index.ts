import { serve } from "@hono/node-server";

import env from "#lib/env";
import ActivityService from "#services/activity.service";
import AlertService from "#services/alert.service";
import ClusterService from "#services/cluster.service";
import DeploymentService from "#services/deployment.service";
import MetricsService from "#services/metrics.service";
import ProxyService from "#services/proxy.service";
import RestartService from "#services/restart.service";
import ShardRecommendationService from "#services/shard-recommendation.service";

import app from "./app";

await DeploymentService.interrupt().catch((error: unknown) => {
  console.error("Could not mark the interrupted deployments", error);
});

serve(
  {
    fetch: app.fetch,
    port: env.PORT,
  },
  (info) => {
    console.log(`Server is running on http://localhost:${info.port}`);
  },
);

ClusterService.recover().catch((error: unknown) => {
  console.error("Could not recover an interrupted deployment", error);
});

AlertService.watch();
RestartService.start();

ShardRecommendationService.start();
ActivityService.start();

MetricsService.start({
  intervalSeconds: env.METRICS_INTERVAL_SECONDS,
  retentionDays: env.METRICS_RETENTION_DAYS,
});

ProxyService.start();
