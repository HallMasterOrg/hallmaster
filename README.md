> [!WARNING]
> HallMaster is currently in development and is not ready for production use. Do not use it or at your own risk.  
> We are currently in the early stages of development.

# HallMaster

HallMaster is an open-source platform designed to centralize the orchestration and monitoring of Discord bots. It aims to provide a unified interface for managing shards, clusters, deployments, and real-time observability. You can focus on building your bot instead of fighting your infrastructure.

## What it does today

- Logs you in with Discord. On a new instance, only the account set in `OWNER_DISCORD_ID` can log in. It becomes the owner, who can then add other Discord accounts as admins or viewers, switch them between the two, remove them, or hand the instance over to an admin (see [Roles](#roles)).
- Registers one Discord bot (its token is checked against Discord) and the container image of your bot.
- Splits the bot's shards into clusters from the dashboard. Each cluster runs as a Docker container that receives `DISCORD_BOT_TOKEN`, `TOTAL_SHARDS` and `SHARD_ID_LIST`, so your bot knows which shards to handle.
- Starts, stops and restarts one cluster or several at once. An action is refused while another one runs on the same cluster or while the layout changes.
- Shows the live status, logs, CPU and memory of each cluster, and the total for the bot.
- Keeps the CPU and memory of the clusters for 7 days, and shows them over the last hour, 6 hours, 24 hours or 7 days.
- Connects the clusters to the Docker networks you pick in the settings, so that the bot reaches a database or another service running in Docker.
- Limits the memory and CPU of every cluster from the settings, applied right away to the running clusters, and suggests limits from the peak use of the last 7 days.
- Raises an alert when a cluster that should run stops, keeps crashing, runs out of memory or fails a deployment.
- Checks every 6 hours how many shards Discord recommends for the bot. When it is more than the bot runs, it raises an alert, warns on the Layout page and offers a layout with the recommended shards spread evenly over the current clusters ("Use N shards"), which you review and save yourself.
- Starts and redeploys the clusters one by one, each once the previous one is ready, and brings every cluster back to the previous version when a redeploy fails (see [Deployments](#deployments)).
- Deploys a new tag of the bot image when your CI calls a webhook (see [Deploy from your CI](#deploy-from-your-ci)).
- Keeps the history of the last 100 deployments, and rolls back to the tag of an earlier one by hand or automatically (see [History and rollback](#history-and-rollback)).
- Lets you set the healthcheck of the clusters and how long a deployment waits for them from the settings, without rebuilding the image.
- Publishes an optional status page at `/status` for the users of your bot: whether each cluster is online, the uptime of the last 90 days, the recent incidents and the state of the Discord Gateway and API. It shows no container, image, log or alert message. Turn it on in the settings.
- Runs an optional proxy in front of the Discord API, so every cluster shares the rate limits of the bot instead of each one hitting them on its own (see [Discord API proxy](#discord-api-proxy)).
- Keeps an activity log of the changes made to the instance for 90 days: who did what and when, whether a member, the CI or HallMaster itself (for example when it puts the previous version back after a failed deployment). Every member can read it from the Activity page. It never stores a secret: no token, registry password, webhook URL or environment variable value.

## What it does not do

- It manages a single bot per instance. There are three roles (owner, admin, viewer) and no finer permissions, such as per cluster or per page.
- It only runs containers on the machine where the backend runs (through the local Docker socket). There is no multi-machine setup yet.
- It does not build your bot: push its image to a registry first, then give HallMaster the image URL.
- It does not scale or reshard on its own: you change the cluster layout by hand.
- Changing the bot token, the image, the environment variables or the healthcheck command in the settings does not restart the running clusters. Redeploy them from the settings to apply the new values. Memory and CPU limits are the exception: they apply to the running clusters right away, and a memory limit under what a running cluster uses is refused.
- Deployments are not free of downtime: each cluster is stopped while its new container starts and connects its shards. The other clusters keep running.
- The Discord API proxy only limits the bots that read `DISCORD_API_URL` (see [Discord API proxy](#discord-api-proxy)). A bot that ignores it keeps calling Discord directly, outside the shared limits.
- There is no alert yet when the proxy goes down. Its containers restart on their own, and the Proxy page shows its state.
- When the proxy is updated, the new version starts with empty buckets and an empty count of invalid requests: the rate limit state is not handed over.

## Roles

- **Owner**: everything an admin can do, plus managing the members, choosing the Docker networks of the clusters and handing the instance over to an admin. An instance always has exactly one owner.
- **Admin**: manages the bot: the token, the image, the environment variables, the cluster layout, the cluster actions, the redeploys and the alerts webhook.
- **Viewer**: looks at everything (the clusters with their logs and stats, the layout, the settings, the alerts, the team and the activity log) but changes nothing. A viewer sees the names of the environment variables, never their values, nor the text of the healthcheck command (only whether a custom command, the image's HEALTHCHECK or none is used), and never the bot token. The API answers their changes with a 403, and a refused change is not written to the activity log. The log never holds what a viewer cannot see: it keeps the names of the environment variables and whether the healthcheck command changed, never a value, a command or a token.

The **Sync** button of the Team page adds the members of the bot's team from the Discord Developer Portal. Admins and developers become admins, read-only members (`read_only`) become viewers, and members who can already log in keep their role.

## Features

> [!NOTE]
> The features presented here are those planned for the future.

- **Orchestration**: Manage shards, clusters, and machines from a single dashboard. Scale dynamically based on usage with quick actions and bulk operations.
- **Monitoring**: Real-time status of your shards, clusters, and machines. Event logging, incident tracking, and alerting.
- **Statistics**: Live and historical resource usage. Bot-level analytics and retrospectives.
- **Deployment**: Rolling updates, automatic rollback on failure, and blue-green deployments to avoid downtime.
- **Development tools**: Environment management, team collaboration, debugging tools, and A/B testing.

## Architecture

HallMaster is organized as a monorepo with the following packages:

| Package | Description | Stack |
|---------|-------------|-------|
| `packages/backend` | REST API, orchestration engine, Docker management | Hono, Prisma, Zod |
| `packages/e2e` | End-to-end tests of the dashboard | Vitest, Playwright |
| `packages/frontend` | Web dashboard | SvelteKit, Skeleton UI |
| `packages/proxy` | Rate limiting proxy in front of the Discord API, run by the backend | Go |

The frontend reuses the backend Zod schemas (`@hallmaster/backend/schemas`) to validate its forms and type the API responses.

The backend communicates with the Docker daemon via Unix socket to manage bot containers. An external library, [`@hallmaster/docker.js`](https://github.com/hallmasterorg/docker.js), provides the low-level Docker API bindings.

## Installation

You need Docker with Compose, and a Discord application (the one of your bot works). The images run on `amd64` and `arm64`.

1. Download the compose file and the settings template in a new folder:

   ```sh
   mkdir hallmaster && cd hallmaster
   curl -fLO https://github.com/HallMasterOrg/hallmaster/releases/latest/download/docker-compose.yml
   curl -fLo .env https://github.com/HallMasterOrg/hallmaster/releases/latest/download/hallmaster.env
   ```

2. Fill `.env`. In the [Discord developer portal](https://discord.com/developers/applications), add `<ORIGIN>/login/discord/callback` to the OAuth2 redirects of your application.

3. Start HallMaster, then open the dashboard on port `4411`:

   ```sh
   docker compose up -d
   ```

To update, run `docker compose pull`, then `docker compose up -d`. The database is migrated when the backend starts, and the clusters of your bot keep running. To stay on a version, set `HALLMASTER_VERSION` in `.env`.

The backend mounts the Docker socket to manage the containers of your bot, so whoever controls the backend controls Docker on the host. It only listens on `127.0.0.1:3000`, and PostgreSQL on `127.0.0.1:5432`. To let a remote CI call the backend, put it behind a reverse proxy with HTTPS, or set `HALLMASTER_BACKEND_HOST` in `.env`. When a port is taken, set `HALLMASTER_BACKEND_PORT` or `HALLMASTER_DATABASE_PORT`. The backend also reads its optional settings from `.env`: they are listed in [`packages/backend/.env.example`](packages/backend/.env.example).

The status page is served by the dashboard at `<ORIGIN>/status`, so sharing its link also shares the URL of your dashboard. If a reverse proxy restricts who can reach the dashboard, let `/status` and `/_app/*` through to keep the page public. While the page is on, the backend reads `https://discordstatus.com/api/v2/summary.json` to show the state of Discord, so it needs outbound access to it. Without it, the page leaves that section out.

The [Discord API proxy](#discord-api-proxy) runs the public `ghcr.io/hallmasterorg/hallmaster-discord-proxy` image by default. On a host that cannot reach ghcr.io, build it from `packages/proxy` (`docker build -t hallmaster-proxy packages/proxy`) and set `PROXY_IMAGE=hallmaster-proxy` in `.env`.

### Build from the source

Clone the repository, copy `.env.example` to `.env` and fill it, then add the build file to the command:

```sh
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

## Development

### Prerequisites

- Node 24
- pnpm 12 (the exact version is pinned in `package.json`)
- Docker

### 1. Clone the repository

```sh
git clone https://github.com/hallmasterorg/hallmaster.git
cd hallmaster
```

### 2. Install dependencies

```sh
pnpm install
```

### 3. Set up the database

Copy the environment templates and fill in your values:

```sh
cp packages/backend/.env.example packages/backend/.env
cp packages/frontend/.env.example packages/frontend/.env
```

Start PostgreSQL (`pnpm prisma:dev` starts a local one), then run the migrations and generate the Prisma client:

```sh
cd packages/backend
pnpm prisma:deploy
pnpm prisma:generate
```

Run `pnpm prisma:generate` again whenever the schema changes, for example after a `git pull`, otherwise the backend fails to start or uses an outdated client.

The dashboard logs you in with Discord. In the [Discord developer portal](https://discord.com/developers/applications), open an application (the one of your bot works), add `http://localhost:5173/login/discord/callback` to its OAuth2 redirects, and copy its client ID and client secret to `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` in `packages/backend/.env`. In the same file, set `OWNER_DISCORD_ID` to the ID of your Discord account and `SECRET` to the output of `openssl rand -base64 32`.

The backend talks to Docker through `/var/run/docker.sock`. If your socket lives elsewhere (Docker Desktop on macOS for example), set `DOCKER_HOST`, e.g. `DOCKER_HOST=unix://$HOME/.docker/run/docker.sock`.

### 4. Start the development servers

Backend (the API documentation is served on `/docs`):

```sh
cd packages/backend
pnpm dev
```

Frontend:

```sh
cd packages/frontend
pnpm dev
```

### 5. Run the tests

```sh
cd packages/backend
pnpm test:unit
pnpm test:integration # requires Docker
```

The end-to-end tests build the backend and the dashboard, start them against a test database, and drive the dashboard in a headless Chromium. They need Docker, and the first run downloads Chromium:

```sh
cd packages/e2e
pnpm browsers:install
pnpm test
```

## Docker networks

The clusters run on Docker's default network, or on the network of the [Discord API proxy](#discord-api-proxy) when it is on. To let the bot reach a database that runs in Docker, tick its network in the Networks section of the settings, then redeploy the clusters. The bot reaches it by its container name or, with Docker Compose, by its service name.

Only the owner can change these networks, and the ones HallMaster itself runs on are not offered. The labels of the bot image are blanked on its containers, so that they cannot create a route in a reverse proxy such as Traefik.

These networks come on top of the one HallMaster picks, so the clusters keep their access to Discord even when the network is `internal`. The network has to exist: a deployment that needs a missing network is refused before any cluster is stopped. Networks created by Docker Compose carry the name of the project, for example `myproject_backend`.

## Deployments

HallMaster never restarts every cluster at once. Saving a layout starts the clusters one by one, and a redeploy (from the settings or from your CI) replaces them one by one: it stops a cluster, starts its new container, waits until it is ready, then moves on to the next one. Each cluster is down while its new container starts, but the bot never runs two containers for the same shards, so it never receives an event twice.

A container is ready once it is healthy when it has a health check, or once it has run for the ready delay (10 seconds by default) otherwise. Declare a health check that passes once the shards of the cluster are connected, so that the next cluster only starts once they are, either as a [`HEALTHCHECK`](https://docs.docker.com/reference/dockerfile/#healthcheck) in the image:

```dockerfile
# the bot creates /tmp/ready once its client is ready
HEALTHCHECK --interval=5s --start-period=5m --start-interval=1s CMD test -f /tmp/ready
```

or as a healthcheck command in the settings (for example `test -f /tmp/ready`), which overrides the image's and applies on the next redeploy. The settings also set the ready delay and how long a deployment waits for a cluster; `CLUSTER_READY_DELAY_SECONDS` and `CLUSTER_READY_TIMEOUT_SECONDS` are the defaults when they are left empty.

When a container exits, turns unhealthy or is not ready in time (300 seconds by default):

- during a redeploy, every cluster already replaced goes back to its previous container and the saved image does not change;
- while a layout starts, HallMaster goes on with the next cluster.

Either way, the cluster gets a "deploy failed" alert with the reason. Each deployment reconnects every shard to Discord, which counts against the daily session start limit of the bot.

While a deployment runs, the clusters show as updating and the other actions on them answer `409 Conflict`. If the backend stops in the middle of a redeploy, it brings the clusters back to their previous containers when it starts again.

### History and rollback

The Deployments page lists the last 100 deployments to the clusters: the CI webhook, the Redeploy clusters button, and the rollbacks. Each one shows its tag, its status, who started it, when, how long it took and why it failed. The last successful one is marked live: a failed deployment brings the clusters back to it. The live deployment is never pruned from the history.

Roll back to an earlier successful deployment with its Roll back button. HallMaster redeploys its tag one cluster at a time, pulling it with the saved credentials when it is not on the machine anymore, and saves the tag once every cluster runs it. A rollback is refused when:

- the deployment did not succeed, or ran another registry or image than the saved one;
- the deployment is live, or has the tag of the live one. A tag such as `latest` can be pushed again, so going back to it would keep the current image. Deploy immutable tags, such as the commit hash, to be able to roll back;
- another operation is running on the clusters.

The tag is rolled back to as it is in the registry now: if it was pushed again since, the rollback runs the new image.

"Roll back automatically when a deploy fails", off by default, is set at the top of the page. A failed deployment already brings every cluster back to its previous container. When one of them cannot go back, HallMaster redeploys the last successful deployment of the saved image. If that one fails too, it stops there and the "deploy failed" alert stays.

## Deploy from your CI

Once your CI has pushed a new tag of the bot image, it can ask HallMaster to deploy it. HallMaster pulls the tag of the image registered in the dashboard, with the saved credentials, then redeploys every cluster with it (stopped clusters stay stopped). Once every cluster runs it, the tag becomes the saved one. The webhook cannot change the registry, the image or the credentials, so a leaked token cannot run another image with your Discord token.

Enable the webhook by generating a token in the settings of the dashboard and store it as a secret of your CI. HallMaster only keeps a hash of it, so it is shown once. Regenerating the token disables the previous one right away. Then call the backend once the image is pushed, and follow the deployment until it ends:

```sh
deployment=$(curl --fail-with-body -X POST http://your-backend:3000/api/webhooks/deploy \
  -H "Authorization: Bearer $HALLMASTER_WEBHOOK_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"tag": "'"$GIT_SHA"'"}' | jq -r .id)

while status=$(curl -fs http://your-backend:3000/api/webhooks/deployments/$deployment \
  -H "Authorization: Bearer $HALLMASTER_WEBHOOK_TOKEN" | jq -r .status) && [ "$status" = RUNNING ]; do
  sleep 5
done
[ "$status" = SUCCEEDED ]
```

`POST /api/webhooks/deploy` answers:

| Status | Meaning |
|--------|---------|
| `202` | The deployment started. The body gives its `id`. |
| `400` | The tag is invalid. |
| `401` | The webhook token is missing or wrong. |
| `403` | No webhook token is generated yet. |
| `404` | The tag is not in the registry: it was not pushed (or not fully pushed) yet, or it has a typo. |
| `409` | The bot is not set up in the dashboard yet, or another operation is running on the clusters. |
| `424` | Docker could not pull the tag, or the registry refused the saved credentials. |

`GET /api/webhooks/deployments/{id}` gives its `status`: `RUNNING`, `SUCCEEDED` or `FAILED` with a `message`. The id stays valid after a restart of the backend, as long as the deployment is among the last 100. A deployment the restart interrupted ends as `FAILED` with "Interrupted by a restart", and the clusters go back to their previous containers.

### Try it locally

The compose file has an optional registry with basic auth on `localhost:5055`, started with the `registry` profile (or `COMPOSE_PROFILES=registry` in `.env`). Set its password in `REGISTRY_PASSWORD` in `.env` (the user is `ci`, unless you set `REGISTRY_USERNAME`):

```sh
docker compose --profile registry up -d
docker login localhost:5055
docker build -t localhost:5055/bot:v1 . && docker push localhost:5055/bot:v1
```

Register `localhost:5055/bot:v1` with the same credentials in the dashboard and apply a layout. Then push `localhost:5055/bot:v2` and call the webhook with `{"tag": "v2"}`. The registry only listens on `127.0.0.1`: a CI on another machine cannot push to it.

## Discord API proxy

Every cluster of a bot shares the same token, so they share its rate limits too: 50 requests per second for the whole bot, the limits of each route, and the 10,000 invalid requests per 10 minutes after which Cloudflare bans the IP for an hour. Clusters that each follow the limits on their own still go over them together.

Turn the proxy on from the Settings tab of the Proxy page. HallMaster then runs it in its own containers, next to the clusters, and gives every cluster deployed afterwards `DISCORD_API_URL=http://hallmaster-proxy:8080/api`. Redeploy the clusters to apply it. Your bot opts in by sending its REST calls there, with Discord as the fallback for the clusters deployed while the proxy is off:

```js
// discord.js
new Client({ intents, rest: { api: process.env.DISCORD_API_URL ?? "https://discord.com/api" } });
```

```py
# discord.py
discord.http.Route.BASE = os.environ.get("DISCORD_API_URL", "https://discord.com/api") + "/v10"
```

The proxy queues the requests of every cluster so that the bot stays under its global limit (set in the same tab, 50 unless Discord raised it) and under the limits Discord announces for each route. A request that would have to wait more than 5 seconds gets a `429` from the proxy, in the same format as Discord's, with an `X-Hallmaster-Proxy` header. Webhooks and interactions do not count against the global limit. When invalid requests pile up, the proxy first slows down the routes that failed recently. Close to the limit, it answers every request itself, except interactions, until the count goes back down, so that Cloudflare never bans the IP. The Activity tab shows the traffic, the rate limits, the latency and the busiest routes.

Restarting or updating the dashboard does not cut the bots off: the proxy runs in its own containers with a restart policy. Its network address belongs to a container that never changes. The proxy itself runs inside that container's network, so updating it (the Update button, or a new `PROXY_IMAGE`) starts the new version beside the old one, and the old one stops only once the new one is ready. No request is refused during the swap. See [`packages/proxy`](packages/proxy/README.md) for the details.

## Contributing

Contributions are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to submit a change, what we accept and how fast we answer. Issues labeled [`good first issue`](https://github.com/hallmasterorg/hallmaster/labels/good%20first%20issue) are a good place to start.

## License

HallMaster is licensed under the [GNU AGPL v3](LICENSE). The Docker client it uses, [`@hallmaster/docker.js`](https://github.com/hallmasterorg/docker.js), is a separate package under the MIT license.
