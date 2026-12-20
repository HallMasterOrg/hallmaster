ALTER TABLE "container_image" ADD COLUMN "memory_limit_mb" INTEGER,
ADD COLUMN "cpu_limit" DOUBLE PRECISION,
ADD COLUMN "healthcheck_command" TEXT,
ADD COLUMN "healthcheck_start_period_seconds" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN "ready_delay_seconds" INTEGER,
ADD COLUMN "ready_timeout_seconds" INTEGER;
