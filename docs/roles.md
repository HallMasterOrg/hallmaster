# Roles

[Back to the README](../README.md)

On a new instance, only the Discord account set in `OWNER_DISCORD_ID` can log in. It becomes the owner, who then adds the other members.

| | Owner | Admin | Viewer |
|---|:-:|:-:|:-:|
| See the clusters, logs, stats, alerts, settings and activity log | ✓ | ✓ | ✓ |
| Manage the bot: token, image, variables, layout, cluster actions, deployments, alerts, proxy, status page | ✓ | ✓ | |
| Manage the members | ✓ | | |
| Choose the Docker networks of the clusters | ✓ | | |
| Hand the instance over to an admin | ✓ | | |

An instance always has exactly one owner.

A viewer sees the names of the environment variables but never their values, nor the healthcheck command or the bot token.

## Sync with your Discord team

The **Sync** button of the Team page adds the members of the bot's team from the Discord developer portal. Admins and developers become admins, read-only members become viewers, and members who can already log in keep their role.

## Activity log

The Activity page keeps the changes made to the instance for 90 days: who did what and when, whether a member, the CI or HallMaster itself. It never stores a secret: no token, registry password, webhook URL or value of an environment variable.
