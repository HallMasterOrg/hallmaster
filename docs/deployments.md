# Deployments

[Back to the README](../README.md)

## How a deployment works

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

## History and rollback

The Deployments page lists the last 100 deployments to the clusters: the CI webhook, the Redeploy clusters button, and the rollbacks. Each one shows its tag, its status, who started it, when, how long it took and why it failed. The last successful one is marked live: a failed deployment brings the clusters back to it. The live deployment is never pruned from the history.

Roll back to an earlier successful deployment with its Roll back button. HallMaster redeploys its tag one cluster at a time, pulling it with the saved credentials when it is not on the machine anymore, and saves the tag once every cluster runs it. A rollback is refused when:

- the deployment did not succeed, or ran another registry or image than the saved one;
- the deployment is live, or has the tag of the live one. A tag such as `latest` can be pushed again, so going back to it would keep the current image. Deploy immutable tags, such as the commit hash, to be able to roll back;
- another operation is running on the clusters.

The tag is rolled back to as it is in the registry now: if it was pushed again since, the rollback runs the new image.

"Roll back automatically when a deploy fails", off by default, is set at the top of the page. A failed deployment already brings every cluster back to its previous container. When one of them cannot go back, HallMaster redeploys the last successful deployment of the saved image. If that one fails too, it stops there and the "deploy failed" alert stays.

## Automatic restart

A cluster that should run starts again when it stops on its own: after a crash, when it runs out of memory, or when the machine reboots. After a reboot, the clusters start one by one, each once the previous one is ready.

HallMaster waits 5 seconds before the first restart, then 30 seconds, 1, 2 and 5 minutes. After 5 restarts in a row, it gives up and says so in the alert, because every restart counts against the daily session start limit of the bot. The count goes back to zero once the cluster has run for 10 minutes, or when you start it yourself.

A cluster stopped with `docker stop` also starts again: stop it from the dashboard instead. A container that was removed is not created again. Turn the automatic restart off in the Restarts section of the settings.

## Logs of an alert

HallMaster keeps the last 50 log lines of the cluster with the alert when it crashes, runs out of memory or fails to deploy, so you can still read them once the container is replaced. Open them from the Alerts page. They are deleted after 30 days, and they are never posted to Discord: the message only links to the dashboard.

## Deploy from your CI

Once your CI has pushed a new tag of the bot image, it can ask HallMaster to deploy it. HallMaster pulls the tag of the image registered in the dashboard, with the saved credentials, then redeploys every cluster with it (stopped clusters stay stopped). Once every cluster runs it, the tag becomes the saved one. The webhook cannot change the registry, the image or the credentials, so a leaked token cannot run another image with your Discord token.

Enable the webhook by generating a token in the settings of the dashboard and store it as a secret of your CI. HallMaster only keeps a hash of it, so it is shown once. Regenerating the token disables the previous one right away. Then call the webhook at the URL of your dashboard once the image is pushed, and follow the deployment until it ends:

```sh
deployment=$(curl --fail-with-body -X POST https://hallmaster.example.com/api/webhooks/deploy \
  -H "Authorization: Bearer $HALLMASTER_WEBHOOK_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"tag": "'"$GIT_SHA"'"}' | jq -r .id)

while status=$(curl -fs https://hallmaster.example.com/api/webhooks/deployments/$deployment \
  -H "Authorization: Bearer $HALLMASTER_WEBHOOK_TOKEN" | jq -r .status) && [ "$status" = RUNNING ]; do
  sleep 5
done
[ "$status" = SUCCEEDED ]
```

The dashboard passes these two calls on to the backend, so the backend does not have to be reachable from your CI. If a reverse proxy restricts who can reach the dashboard, let `/api/webhooks/*` through.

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
| `502` | The dashboard could not reach the backend. |

`GET /api/webhooks/deployments/{id}` gives its `status`: `RUNNING`, `SUCCEEDED` or `FAILED` with a `message`. The id stays valid after a restart of the backend, as long as the deployment is among the last 100. A deployment the restart interrupted ends as `FAILED` with "Interrupted by a restart", and the clusters go back to their previous containers.

### Try it locally

From a clone of the repository, `docker-compose.registry.yml` starts a registry with basic auth on `localhost:5055`. Set its password in `REGISTRY_PASSWORD` in `.env` (the user is `ci`, unless you set `REGISTRY_USERNAME`):

```sh
docker compose -f docker-compose.registry.yml up -d
docker login localhost:5055
docker build -t localhost:5055/bot:v1 . && docker push localhost:5055/bot:v1
```

Register `localhost:5055/bot:v1` with the same credentials in the dashboard and apply a layout. Then push `localhost:5055/bot:v2` and call the webhook with `{"tag": "v2"}`. The registry only listens on `127.0.0.1`: a CI on another machine cannot push to it.
