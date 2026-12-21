CREATE TYPE "DeploymentStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED');

CREATE TYPE "DeploymentSource" AS ENUM ('DASHBOARD', 'CI', 'ROLLBACK', 'AUTO_ROLLBACK');

ALTER TABLE "container_image" ADD COLUMN "auto_rollback" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "deployment" (
    "id" TEXT NOT NULL,
    "bot_id" TEXT NOT NULL,
    "server_name" TEXT NOT NULL,
    "image" TEXT NOT NULL,
    "tag" TEXT NOT NULL,
    "status" "DeploymentStatus" NOT NULL DEFAULT 'RUNNING',
    "message" TEXT,
    "source" "DeploymentSource" NOT NULL,
    "user_id" TEXT,
    "user_name" TEXT,
    "rolled_back_to_id" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "deployment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "deployment_bot_id_started_at_idx" ON "deployment"("bot_id", "started_at");

ALTER TABLE "deployment" ADD CONSTRAINT "deployment_bot_id_fkey" FOREIGN KEY ("bot_id") REFERENCES "bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "deployment" ADD CONSTRAINT "deployment_rolled_back_to_id_fkey" FOREIGN KEY ("rolled_back_to_id") REFERENCES "deployment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
