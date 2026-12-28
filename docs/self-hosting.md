# Self-hosting

[Back to the README](../README.md)

The [installation](../README.md#installation) gets HallMaster running. This page covers what comes after.

## Updates

Run `docker compose pull`, then `docker compose up -d`. The database is migrated when the backend starts, and the clusters of your bot keep running. To stay on a version, set `HALLMASTER_VERSION` in `.env`.

When a new version is out, the dashboard tells the owner and the admins and links to its release notes. To find out, the backend asks the GitHub API at most every 6 hours, or every 30 minutes while GitHub does not answer. Set `UPDATE_CHECK=false` in `.env` to turn it off.

## Ports

| Service | Address | To change it, set in `.env` |
|---|---|---|
| Dashboard | `4411`, on every interface | |
| Backend | `127.0.0.1:3000` | `HALLMASTER_BACKEND_HOST`, `HALLMASTER_BACKEND_PORT` |
| PostgreSQL | `127.0.0.1:5432` | `HALLMASTER_DATABASE_PORT` |

The backend mounts the Docker socket to manage the containers of your bot, so whoever controls the backend controls Docker on the host. Keep it on `127.0.0.1`: a remote CI [deploys through the dashboard](deployments.md#deploy-from-your-ci).

The backend also reads its optional settings from `.env`. They are listed in [`packages/backend/.env.example`](../packages/backend/.env.example).

## Status page

The dashboard serves the status page at `<ORIGIN>/status`, so sharing its link also shares the URL of your dashboard. It shows whether each cluster is online, the uptime of the last 90 days, the recent incidents and the state of Discord. It never shows a container, an image, a log or an alert message. Turn it on in the settings.

If a reverse proxy restricts who can reach the dashboard, let these paths through to keep the page public:

- `/status`
- `/_app/immutable/*`
- `/_app/remote/*/getPublicStatus`

The state of Discord comes from `https://discordstatus.com/api/v2/summary.json`. The page leaves that section out when the backend cannot reach it.

## Docker networks

The clusters run on Docker's default network, or on the network of the [Discord API proxy](discord-api-proxy.md) when it is on. To let the bot reach a database that runs in Docker, tick its network in the Networks section of the settings, then redeploy the clusters. The bot reaches it by its container name or, with Docker Compose, by its service name.

Only the owner can change these networks, and the ones HallMaster itself runs on are not offered. The labels of the bot image are blanked on its containers, so that they cannot create a route in a reverse proxy such as Traefik.

These networks come on top of the one HallMaster picks, so the clusters keep their access to Discord even when the network is `internal`. The network has to exist: a deployment that needs a missing network is refused before any cluster is stopped. Networks created by Docker Compose carry the name of the project, for example `myproject_backend`.

## Without access to ghcr.io

The [Discord API proxy](discord-api-proxy.md) runs the public `ghcr.io/hallmasterorg/hallmaster-discord-proxy` image. On a host that cannot reach ghcr.io, build it from the source and set `PROXY_IMAGE=hallmaster-proxy` in `.env`:

```sh
docker build -t hallmaster-proxy packages/proxy
```

## Build from the source

Clone the repository, copy `.env.example` to `.env` and fill it, then add the build file to the command:

```sh
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```
