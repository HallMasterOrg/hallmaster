ALTER TABLE "cluster" ADD COLUMN "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "stopped_at" TIMESTAMP(3);

UPDATE "cluster" SET "created_at" = LEAST(
    "created_at",
    COALESCE((SELECT MIN("started_at") FROM "alert" WHERE "alert"."bot_id" = "cluster"."bot_id" AND "alert"."cluster_id" = "cluster"."id"), "created_at"),
    COALESCE((SELECT MIN("at") FROM "cluster_sample" WHERE "cluster_sample"."bot_id" = "cluster"."bot_id" AND "cluster_sample"."cluster_id" = "cluster"."id"), "created_at")
);

UPDATE "cluster" SET "stopped_at" = CURRENT_TIMESTAMP WHERE "desired_status" = 'STOPPED';

ALTER TABLE "alert" ADD COLUMN "shard_ids" INTEGER[] DEFAULT ARRAY[]::INTEGER[];

UPDATE "alert" SET "shard_ids" = "cluster"."shard_ids"
FROM "cluster"
WHERE "cluster"."bot_id" = "alert"."bot_id" AND "cluster"."id" = "alert"."cluster_id";

CREATE TABLE "status_page" (
    "bot_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "name" TEXT,
    "description" TEXT,

    CONSTRAINT "status_page_pkey" PRIMARY KEY ("bot_id")
);

ALTER TABLE "status_page" ADD CONSTRAINT "status_page_bot_id_fkey" FOREIGN KEY ("bot_id") REFERENCES "bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
