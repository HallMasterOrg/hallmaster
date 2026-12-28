CREATE TABLE "alert_logs" (
    "alert_id" TEXT NOT NULL,
    "lines" JSONB NOT NULL,

    CONSTRAINT "alert_logs_pkey" PRIMARY KEY ("alert_id")
);

ALTER TABLE "alert_logs" ADD CONSTRAINT "alert_logs_alert_id_fkey" FOREIGN KEY ("alert_id") REFERENCES "alert"("id") ON DELETE CASCADE ON UPDATE CASCADE;
