# Discord API proxy

[Back to the README](../README.md)

Every cluster of a bot shares the same token, so they share its rate limits too: 50 requests per second for the whole bot, the limits of each route, and the 10,000 invalid requests per 10 minutes after which Cloudflare bans the IP for an hour. Clusters that each follow the limits on their own still go over them together.

## Connect your bot

Turn the proxy on from the Settings tab of the Proxy page. HallMaster then runs it in its own containers, next to the clusters, and gives every cluster deployed afterwards `DISCORD_API_URL=http://hallmaster-proxy:8080/api`. Redeploy the clusters to apply it. Your bot opts in by sending its REST calls there, with Discord as the fallback for the clusters deployed while the proxy is off:

```js
// discord.js
new Client({ intents, rest: { api: process.env.DISCORD_API_URL ?? "https://discord.com/api" } });
```

```py
# discord.py
discord.http.Route.BASE = os.environ.get("DISCORD_API_URL", "https://discord.com/api") + "/v10"
```

## How it limits the requests

The proxy queues the requests of every cluster so that the bot stays under its global limit (set in the same tab, 50 unless Discord raised it) and under the limits Discord announces for each route. A request that would have to wait more than 5 seconds gets a `429` from the proxy, in the same format as Discord's, with an `X-Hallmaster-Proxy` header. Webhooks and interactions do not count against the global limit. When invalid requests pile up, the proxy first slows down the routes that failed recently. Close to the limit, it answers every request itself, except interactions, until the count goes back down, so that Cloudflare never bans the IP. The Activity tab shows the traffic, the rate limits, the latency and the busiest routes.

## Updates

Restarting or updating the dashboard does not cut the bots off: the proxy runs in its own containers with a restart policy. Its network address belongs to a container that never changes. The proxy itself runs inside that container's network, so updating it (the Update button, or a new `PROXY_IMAGE`) starts the new version beside the old one, and the old one stops only once the new one is ready. No request is refused during the swap. See [`packages/proxy`](../packages/proxy/README.md) for the details.

## Limits

- A bot that does not read `DISCORD_API_URL` keeps calling Discord directly, outside the shared limits.
- There is no alert yet when the proxy goes down. Its containers restart on their own, and the Proxy page shows its state.
- After an update, the new version starts with an empty count of invalid requests and learns the rate limits again.
