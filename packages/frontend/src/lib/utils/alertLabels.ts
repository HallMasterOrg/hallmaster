import type { AlertKind } from "@hallmaster/backend/schemas";

const alertLabels: Record<AlertKind, string> = {
  STOPPED: "down",
  CRASH_LOOP: "crash loop",
  OOM_KILLED: "out of memory",
  DEPLOY_FAILED: "deploy failed",
  MORE_SHARDS_RECOMMENDED: "more shards",
};

export default alertLabels;
