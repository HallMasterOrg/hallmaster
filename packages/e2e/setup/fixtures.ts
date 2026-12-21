// The bot id is read back by the backend from the first segment of the token.
export const BOT_ID = "424242424242424242";
export const BOT_TOKEN = `${Buffer.from(BOT_ID).toString("base64")}.e2e.token`;

export const BOT_PROFILE = {
  id: BOT_ID,
  username: "hallmaster-e2e",
  global_name: "HallMaster E2E",
  discriminator: "0",
  avatar: null,
  banner: null,
  accent_color: null,
};

export const RECOMMENDED_SHARDS = 2;

export const CONTAINER_IMAGE = "nginx:alpine";

export const PROXY_IMAGE = "hallmaster-proxy:e2e";

export const REGISTRY = { name: "hallmaster-e2e-registry", address: "localhost:5057" };

export const DISCORD_CLIENT = { id: "e2e-client", secret: "e2e-client-secret" };

export const OWNER = {
  id: "111111111111111111",
  username: "owner",
  global_name: "Owner",
  discriminator: "0",
  avatar: null,
};

export const STRANGER = {
  id: "222222222222222222",
  username: "stranger",
  global_name: "Stranger",
  discriminator: "0",
  avatar: null,
};

export const TEAMMATE = {
  id: "333333333333333333",
  username: "teammate",
  global_name: "Teammate",
  discriminator: "0",
  avatar: null,
};

export const READ_ONLY_TEAMMATE = {
  id: "444444444444444444",
  username: "reader",
  global_name: "Reader",
  discriminator: "0",
  avatar: null,
};

export const VIEWER = {
  id: "666666666666666666",
  username: "viewer",
  global_name: "Viewer",
  discriminator: "0",
  avatar: null,
};

export const WEBHOOK = { id: "555555555555555555", token: "e2e-webhook-token" };
export const WEBHOOK_URL = `https://discord.com/api/webhooks/${WEBHOOK.id}/${WEBHOOK.token}`;
