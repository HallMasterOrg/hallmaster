# Development

[Back to the README](../README.md)

## Prerequisites

- Node 24
- pnpm 12 (the exact version is pinned in `package.json`)
- Docker

## 1. Clone the repository

```sh
git clone https://github.com/hallmasterorg/hallmaster.git
cd hallmaster
```

## 2. Install dependencies

```sh
pnpm install
```

## 3. Set up the database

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

## 4. Start the development servers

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

## 5. Run the tests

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

## Architecture

HallMaster is a monorepo:

| Package | Description | Stack |
|---------|-------------|-------|
| `packages/backend` | REST API, orchestration engine, Docker management | Hono, Prisma, Zod |
| `packages/e2e` | End-to-end tests of the dashboard | Vitest, Playwright |
| `packages/frontend` | Web dashboard | SvelteKit, Skeleton UI |
| `packages/proxy` | Rate limiting proxy in front of the Discord API, run by the backend | Go |

The frontend reuses the backend Zod schemas (`@hallmaster/backend/schemas`) to validate its forms and type the API responses.

The backend communicates with the Docker daemon via Unix socket to manage bot containers. An external library, [`@hallmaster/docker.js`](https://github.com/hallmasterorg/docker.js), provides the low-level Docker API bindings.
