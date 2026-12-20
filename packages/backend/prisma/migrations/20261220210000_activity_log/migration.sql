
-- CreateEnum
CREATE TYPE "ActivityActorKind" AS ENUM ('USER', 'CI', 'SYSTEM');

-- CreateTable
CREATE TABLE "activity" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_kind" "ActivityActorKind" NOT NULL,
    "actor_id" TEXT,
    "actor_name" TEXT NOT NULL,
    "actor_avatar" TEXT,
    "action" TEXT NOT NULL,
    "target_id" TEXT,
    "target_name" TEXT,
    "details" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "activity_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "activity_at_id_idx" ON "activity"("at", "id");

-- CreateIndex
CREATE INDEX "activity_actor_id_at_idx" ON "activity"("actor_id", "at");

-- CreateIndex
CREATE INDEX "activity_action_at_idx" ON "activity"("action", "at");

