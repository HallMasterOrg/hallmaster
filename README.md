<p align="center">
  <img src="docs/assets/banner.png" alt="HallMaster: run and monitor your Discord bot" width="100%">
</p>

<p align="center">
  <a href="#installation">Installation</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#roadmap">Roadmap</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="https://github.com/HallMasterOrg/hallmaster/issues">Issues</a>
</p>

<p align="center">
  <a href="https://github.com/HallMasterOrg/hallmaster/releases"><img src="https://img.shields.io/github/v/release/HallMasterOrg/hallmaster?color=5865f2" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/HallMasterOrg/hallmaster?color=5865f2" alt="License: AGPL-3.0"></a>
  <a href="https://github.com/HallMasterOrg/hallmaster/actions/workflows/e2e.yaml"><img src="https://img.shields.io/github/actions/workflow/status/HallMasterOrg/hallmaster/e2e.yaml?branch=main&label=e2e%20tests" alt="End-to-end tests"></a>
</p>

HallMaster is a self-hosted dashboard to run your Discord bot: follow its logs, CPU and memory, get an alert when it goes down, and deploy a new version from your CI. It works with a bot written in any language, as long as it ships as a Docker image.

A small bot runs in a single container. When it grows and Discord asks you to split it into shards (required from 2,500 servers), HallMaster groups them into clusters, each in its own container, and starts, updates and monitors them for you.

![The clusters page: the shards, logs, CPU and memory of a running cluster](docs/assets/dashboard.png)

> [!WARNING]
> HallMaster is in development and not ready for production yet.

## What it does

- **Clusters**: run the bot in one container or spread its shards over several, then start, stop and restart them from the dashboard. A cluster that crashes starts again on its own.
- **Monitoring**: live logs of each cluster, and its CPU and memory over the last 7 days.
- **Alerts**: know when a cluster stops, keeps crashing, runs out of memory or fails to deploy, or when Discord recommends more shards. Alerts can be sent to a Discord channel.
- **Deployments**: replace the clusters one at a time, from the dashboard or your CI, and go back to the previous version when one fails.
- **Discord API proxy**: make every cluster share the rate limits of the bot. Optional.
- **Status page**: show your users whether the bot is up. Optional.
- **Team**: log in with Discord, as an owner, admin or viewer, with a log of who changed what.

## What it does not do

- Run several bots: one instance manages one bot.
- Run clusters on several machines: they all run where HallMaster runs.
- Build your bot: push its image to a registry first.
- Reshard on its own: you choose the layout, HallMaster only suggests one.
- Deploy without any downtime: each cluster is offline while its new container starts. The others keep running.

## Installation

You need Docker with Compose, and a Discord application (the one of your bot works). The images run on `amd64` and `arm64`.

1. Download the compose file and the settings template in a new folder:

   ```sh
   mkdir hallmaster && cd hallmaster
   curl -fLO https://github.com/HallMasterOrg/hallmaster/releases/latest/download/docker-compose.yml
   curl -fLo .env https://github.com/HallMasterOrg/hallmaster/releases/latest/download/hallmaster.env
   ```

2. Fill `.env`: each setting is explained in the file. In the [Discord developer portal](https://discord.com/developers/applications), add `<ORIGIN>/login/discord/callback` to the OAuth2 redirects of your application.

3. Start HallMaster, then open the dashboard on port `4411`:

   ```sh
   docker compose up -d
   ```

Each cluster gets `DISCORD_BOT_TOKEN`, `TOTAL_SHARDS` and `SHARD_ID_LIST` as environment variables, and your bot has to run these shards. A bot with a single shard only needs the token. With discord.js:

```js
const client = new Client({
  intents,
  shards: process.env.SHARD_ID_LIST.split(",").map(Number),
  shardCount: Number(process.env.TOTAL_SHARDS),
});

client.login(process.env.DISCORD_BOT_TOKEN);
```

> [!IMPORTANT]
> HallMaster controls Docker on its host through the Docker socket. Only give access to people you trust with that machine.

## Documentation

| Guide | What you will find |
|---|---|
| [Self-hosting](docs/self-hosting.md) | Updates, ports, reverse proxy, status page, Docker networks |
| [Deployments](docs/deployments.md) | Health checks, rollback, deploying from your CI |
| [Discord API proxy](docs/discord-api-proxy.md) | Turning it on and connecting your bot |
| [Roles](docs/roles.md) | What owners, admins and viewers can do |
| [Development](docs/development.md) | Project structure, local setup, tests |

## Roadmap

| Planned | What |
|---|---|
| Q1 2027 | First outside users on real bots |
| Q2 2027 | Canary and blue-green deployments |
| End of Q2 2027 | Stable release |
| Not scheduled | Clusters on several machines, [messaging between clusters](https://github.com/HallMasterOrg/hallmaster/issues/153), [secrets encrypted at rest](https://github.com/HallMasterOrg/hallmaster/issues/134) |

## Contributing

Bug reports, tests, documentation and code are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) says how to send a change, what we accept and how fast we answer. The [good first issues](https://github.com/HallMasterOrg/hallmaster/labels/good%20first%20issue) are made for a first contribution. Report a security problem [by email](mailto:hallmaster@a1ex.fr), not in an issue.

HallMaster is made by [a9ex](https://github.com/a9ex), [zowks](https://github.com/zowks) and [Ximaz](https://github.com/Ximaz). Thanks to [rajvveer](https://github.com/rajvveer) for [their contribution](https://github.com/HallMasterOrg/hallmaster/pull/188).

## License

[GNU AGPL v3](LICENSE): you can use, change and share HallMaster, but if you offer a modified version to others, even over a network, you must share its source. The Docker client it uses, [`@hallmaster/docker.js`](https://github.com/HallMasterOrg/docker.js), is a separate package under the MIT license. The logo is based on the bot icon from [Lucide](https://lucide.dev/icons/bot), under the [ISC license](packages/frontend/src/lib/assets/favicon.LICENSE.txt).
