UPDATE "alert_webhook"
SET "kinds" = array_append("kinds", 'MORE_SHARDS_RECOMMENDED'::"AlertKind")
WHERE "kinds" @> ARRAY['STOPPED', 'CRASH_LOOP', 'OOM_KILLED', 'DEPLOY_FAILED']::"AlertKind"[]
  AND NOT ("kinds" @> ARRAY['MORE_SHARDS_RECOMMENDED']::"AlertKind"[]);
