CREATE TABLE "proxy_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "global_limit" INTEGER NOT NULL DEFAULT 50,
    "admin_token" TEXT NOT NULL,

    CONSTRAINT "proxy_settings_pkey" PRIMARY KEY ("id")
);
