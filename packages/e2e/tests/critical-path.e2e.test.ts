import { execFileSync } from "node:child_process";

import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import {
  BOT_ID,
  BOT_PROFILE,
  BOT_TOKEN,
  CONTAINER_IMAGE,
  OWNER,
  READ_ONLY_TEAMMATE,
  RECOMMENDED_SHARDS,
  REGISTRY,
  STRANGER,
  VIEWER,
  WEBHOOK_URL,
  TEAMMATE,
} from "../setup/fixtures";
import {
  adminRow,
  clusterRow,
  countRemoteCalls,
  newPage,
  openBrowser,
  useDiscordAccount,
  visible,
} from "./browser";

// The steps share one browser and one backend: each one starts where the previous one stopped.
let browser: Browser;
let page: Page;

beforeAll(async () => {
  ({ browser, page } = await openBrowser());
});

beforeEach(({ task, onTestFailed }) => {
  onTestFailed(async () => {
    await page.screenshot({ path: `.logs/${task.name.replaceAll(" ", "-")}.png`, fullPage: true });
  });
});

afterAll(async () => {
  await browser.close();
});

function discordLogin(page: Page) {
  return page.getByRole("link", { name: "Continue with Discord" });
}

async function expectNoRequestLoop(page: Page) {
  const remoteCalls = countRemoteCalls(page);
  const login = discordLogin(page);
  await login.focus();
  const callsBefore = remoteCalls();
  await page.waitForTimeout(2_000);

  expect(remoteCalls() - callsBefore).toBe(0);
  expect(await login.evaluate((link) => link === document.activeElement)).toBe(true);
}

const names = (inputs: HTMLInputElement[]) => inputs.map((input) => input.value);
const focusedElement = (element: Element) => element === document.activeElement;

type WebhookMessage = { content?: string; embeds: { title: string }[] };

async function webhookMessages() {
  const response = await fetch(`${inject("discordURL")}/test/webhook-messages`);

  return (await response.json()) as WebhookMessage[];
}

async function recommendShards(shards: number) {
  const response = await fetch(`${inject("discordURL")}/test/recommended-shards`, {
    method: "PUT",
    body: JSON.stringify({ shards }),
  });

  expect(response.ok).toBe(true);
}

const titles = async () => (await webhookMessages()).map(({ embeds }) => embeds[0].title);

// The memory widgets show "(0 Bytes)" until the first sample arrives.
const memorySample = /\(\d+(\.\d+)? (KB|MB|GB)\)/;

const memberRole = (page: Page, user: { username: string }) =>
  adminRow(page, user).getByRole("radio", { checked: true }).getAttribute("value");

const chooseRole = (page: Page, group: string, role: "Admin" | "Viewer") =>
  page.getByRole("radiogroup", { name: group, exact: true }).getByText(role).click();

function docker(...args: string[]) {
  return execFileSync("docker", args).toString().trim();
}

function containerImage(clusterId: number) {
  return docker("inspect", "--format", "{{.Config.Image}}", `${BOT_ID}-${clusterId}`);
}

function pushBotImage(tag: string) {
  docker("tag", CONTAINER_IMAGE, `${REGISTRY.address}/bot:${tag}`);
  docker("push", "--quiet", `${REGISTRY.address}/bot:${tag}`);
}

async function deployFromCI(token: string, tag: string) {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const started = await fetch(`${inject("baseURL")}/api/webhooks/deploy`, {
    method: "POST",
    headers,
    body: JSON.stringify({ tag }),
  });
  expect(started.status).toBe(202);
  const { id } = (await started.json()) as { id: string };

  await expect
    .poll(
      async () => {
        const response = await fetch(`${inject("baseURL")}/api/webhooks/deployments/${id}`, {
          headers,
        });

        return ((await response.json()) as { status: string }).status;
      },
      { timeout: 30_000, interval: 500 },
    )
    .toBe("SUCCEEDED");
}

function containerEnvironment(clusterId: number) {
  const output = execFileSync("docker", [
    "inspect",
    "--format",
    "{{json .Config.Env}}",
    `${BOT_ID}-${clusterId}`,
  ]);

  return JSON.parse(output.toString()) as string[];
}

function inspectContainer(clusterId: number, format: string) {
  return execFileSync("docker", ["inspect", "--format", format, `${BOT_ID}-${clusterId}`])
    .toString()
    .trim();
}

const MB = 1024 * 1024;
const NETWORK = "hallmaster-e2e-database";

beforeAll(() => {
  docker("network", "create", "--internal", NETWORK);
});

afterAll(() => {
  docker("network", "rm", "--force", NETWORK);
});

describe("first visit", () => {
  it("sends the first visitor of a new instance to the setup page", async () => {
    await page.goto("/clusters");
    await page.waitForURL("**/setup");

    await visible(discordLogin(page));
    await expectNoRequestLoop(page);
  });

  it("sends the login page to the setup page while there is no account", async () => {
    await page.goto("/login");
    await page.waitForURL("**/setup");
  });
});

describe("onboarding", () => {
  it("creates the account with Discord and moves to the bot step", async () => {
    await discordLogin(page).click();

    await page.waitForURL("**/setup");
    await visible(page.getByLabel("Container image url"));
  });

  it("keeps the dashboard closed until the bot is registered", async () => {
    for (const path of ["/clusters", "/stats", "/layout", "/settings"]) {
      const response = await page.request.get(path, { maxRedirects: 0 });

      expect(response.status()).toBe(303);
      expect(response.headers().location).toBe("/setup");
    }
  });

  it("asks a visitor without a session to log in before the bot step", async () => {
    const visitor = await newPage(browser);

    await visitor.goto("/setup");
    await visitor.waitForURL("**/login");

    await discordLogin(visitor).click();

    await visitor.waitForURL("**/setup");
    await visible(visitor.getByLabel("Container image url"));
    await visitor.context().close();
  });

  it("refuses another Discord account", async () => {
    const stranger = await newPage(browser);
    await useDiscordAccount(stranger, STRANGER);

    await stranger.goto("/login");
    await discordLogin(stranger).click();

    await stranger.waitForURL("**/login?error=forbidden");
    await visible(stranger.getByText("This Discord account cannot access this instance"));
    await stranger.context().close();
  });

  it("ends the login with the generic error when the backend refuses the Discord code", async () => {
    const unknown = await newPage(browser);
    // An account the fake Discord does not know: it sends back an empty code.
    await useDiscordAccount(unknown, { id: "1" });

    await unknown.goto("/login");
    await discordLogin(unknown).click();

    await unknown.waitForURL("**/login?error=failed");
    await visible(unknown.getByText("Discord authentication failed, please try again"));
    await unknown.context().close();
  });

  it("shows Discord's reason when the bot token is refused", async () => {
    await page.getByLabel("Container image url").fill(CONTAINER_IMAGE);
    await page.getByLabel("Bot token").fill(`${BOT_TOKEN}.wrong`);
    await page.getByRole("button", { name: "Register bot" }).click();

    await visible(page.getByText("Invalid Discord bot token"));
    expect(new URL(page.url()).pathname).toBe("/setup");
  });

  it("shows Docker's reason when the container image cannot be pulled", async () => {
    // Nothing listens on port 1, so the pull fails after the bot itself is registered.
    await page.getByLabel("Container image url").fill("127.0.0.1:1/missing:latest");
    await page.getByLabel("Bot token").fill(BOT_TOKEN);
    await page.getByRole("button", { name: "Register bot" }).click();

    await visible(page.getByText(/^Docker Engine API returned/));
    expect(new URL(page.url()).pathname).toBe("/setup");
  });

  // The bot already exists from the previous step: the setup carries on with the image.
  it("registers the bot", async () => {
    await page.getByLabel("Container image url").fill(CONTAINER_IMAGE);
    await page.getByLabel("Bot token").fill(BOT_TOKEN);
    await page.getByRole("button", { name: "Register bot" }).click();

    await page.waitForURL("**/setup?step=runtime", { timeout: 120_000 });
    await visible(page.getByText("No variables yet"));

    await page.reload();
    await visible(page.getByText("No variables yet"));
  });

  it("skips the runtime step without saving anything", async () => {
    await page.getByRole("button", { name: "Add variable" }).click();
    await page.getByLabel("Name").fill("DRAFT");
    await page.getByRole("link", { name: "Skip for now" }).click();
    await page.waitForURL("**/layout");

    await page.goto("/setup?step=runtime");
    await visible(page.getByText("No variables yet"));
  });

  it("saves the runtime step and moves to the layout", async () => {
    await page.getByRole("button", { name: "Add variable" }).click();
    await page.getByRole("button", { name: "Save and continue" }).click();
    await visible(page.getByRole("alert").getByText("Name is required"));

    await page.getByLabel("Name").fill("LOG_LEVEL");
    await page.getByLabel("Value of LOG_LEVEL").fill("info");
    await page.getByText("Advanced: Docker networks").click();
    await page.getByRole("checkbox", { name: NETWORK }).check();
    await page.getByRole("button", { name: "Save and continue" }).click();
    await page.waitForURL("**/layout");

    await page.goto("/setup?step=runtime");
    expect(await page.getByLabel("Value of LOG_LEVEL").inputValue()).toBe("info");
    expect(await page.getByRole("checkbox", { name: NETWORK }).isChecked()).toBe(true);

    await page.getByRole("checkbox", { name: NETWORK }).uncheck();
    await page.getByRole("button", { name: "Save and continue" }).click();
    await page.waitForURL("**/layout");
  });

  it("shows the dashboard of the new bot", async () => {
    await page.goto("/clusters");
    await visible(page.getByText("No clusters"));
    await visible(page.getByText(BOT_PROFILE.global_name));
    await visible(page.getByText(OWNER.global_name, { exact: true }));
    await visible(page.getByText(`@${OWNER.username}`));
  });

  it("closes the setup page once the bot is registered", async () => {
    await page.goto("/setup");
    await page.waitForURL("**/clusters");
  });
});

describe("environment", () => {
  it("imports a .env file and saves its variables", async () => {
    await page.goto("/settings");
    await page.getByLabel("Import a .env file").setInputFiles({
      name: ".env",
      mimeType: "text/plain",
      buffer: Buffer.from('# bot\nLOG_LEVEL=debug\nexport GREETING="hello world"\n'),
    });

    await visible(page.getByLabel("Value of GREETING"));
    await page.getByRole("button", { name: "Add variable" }).click();
    await expect.poll(() => page.getByLabel("Name").last().evaluate(focusedElement)).toBe(true);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await visible(page.getByRole("alert").getByText("Name is required"));

    await page.getByRole("button", { name: "Remove the new variable" }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await visible(page.getByText("Environment saved"));
    expect(await page.getByLabel("Name").evaluateAll(names)).toEqual(["LOG_LEVEL", "GREETING"]);

    await page.reload();
    await visible(page.getByLabel("Value of LOG_LEVEL"));
  });

  it("merges a pasted .env and resets to the saved variables", async () => {
    await page.getByRole("button", { name: "Add variable" }).click();
    await page
      .getByLabel("Name")
      .last()
      .evaluate((input) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", "LOG_LEVEL=warn\nEXTRA=1");
        input.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
        );
      });

    await expect
      .poll(() => page.getByLabel("Name").evaluateAll(names))
      .toEqual(["GREETING", "LOG_LEVEL", "EXTRA"]);
    expect(await page.getByLabel("Value of LOG_LEVEL").inputValue()).toBe("warn");
    expect(await page.getByLabel("Value of EXTRA").inputValue()).toBe("1");

    await page.getByRole("button", { name: "Reset" }).click();
    await expect
      .poll(() => page.getByLabel("Name").evaluateAll(names))
      .toEqual(["GREETING", "LOG_LEVEL"]);
    expect(await page.getByLabel("Value of LOG_LEVEL").inputValue()).toBe("debug");
  });
});

describe("cluster layout", () => {
  it("shows the number of shards recommended by Discord", async () => {
    await page.goto("/layout");

    const recommended = page.getByText("Discord recommends");
    await expect
      .poll(async () => (await recommended.textContent())?.replace(/\s+/g, " ").trim(), {
        timeout: 10_000,
      })
      .toBe(`Discord recommends ${RECOMMENDED_SHARDS} shards for this bot`);
  });

  it("applies a layout of two clusters and starts them", async () => {
    await page.getByRole("button", { name: "Add a cluster" }).click();
    await page.getByRole("button", { name: "Add a shard" }).click();
    await page.getByRole("button", { name: "Add a cluster" }).click();

    await page.getByRole("button", { name: "Save changes" }).click();
    await page.getByRole("button", { name: "Confirm action" }).click();
    await visible(page.getByText("Successfully applied layout"));

    await page.goto("/clusters");
    await visible(clusterRow(page, 0).getByText("running", { exact: true }));
    await visible(clusterRow(page, 1).getByText("running", { exact: true }));
    expect(containerEnvironment(1)).toEqual(
      expect.arrayContaining(["LOG_LEVEL=debug", "GREETING=hello world"]),
    );
  });
});

describe("cluster numbers", () => {
  it("gives a new cluster the number of the one it replaces", async () => {
    await page.goto("/layout");
    await page.getByRole("button", { name: "Remove the cluster" }).first().click();
    await page.getByRole("button", { name: "Add a cluster" }).click();

    const titles = await page.getByText(/^Cluster \d+/).allInnerTexts();
    expect(titles.map((title) => title.match(/^Cluster \d+/)?.[0])).toEqual([
      "Cluster 00",
      "Cluster 01",
      "Cluster 00",
    ]);
    await page.goto("/clusters");
  });
});

describe("cluster actions", () => {
  it("stops a cluster and starts it again", async () => {
    const row = clusterRow(page, 1);

    await page.getByRole("button", { name: "stop cluster 01" }).click();
    await visible(row.getByText("stopped", { exact: true }));
    await visible(clusterRow(page, 0).getByText("running", { exact: true }));

    await page.getByRole("button", { name: "start cluster 01" }).click();
    await visible(row.getByText("running", { exact: true }));
  });

  it("starts a crashed cluster again, until it is turned off", async () => {
    await page.waitForTimeout(1_500);
    docker("kill", `${BOT_ID}-0`);
    expect(inspectContainer(0, "{{.State.Status}}")).toBe("exited");

    await expect
      .poll(() => inspectContainer(0, "{{.State.Status}}"), { timeout: 20_000, interval: 500 })
      .toBe("running");

    await page.goto("/settings");
    await page.getByText("Restart the clusters automatically").click();
    await visible(page.getByText("Automatic restart off"));

    await page.goto("/clusters");
    await visible(clusterRow(page, 0).getByText("running", { exact: true }));
  });
});

describe("activity", () => {
  const entry = (text: string | RegExp) => page.getByRole("listitem").filter({ hasText: text });

  it("shows who restarted a cluster and changed the layout", async () => {
    await page.getByRole("button", { name: "restart cluster 00" }).click();
    await visible(page.getByText("Cluster 00 successfully restarted"));

    await page.getByRole("link", { name: "Activity" }).click();
    await page.waitForURL("**/activity");

    await visible(entry(`${OWNER.global_name} restarted cluster 0`));
    await visible(entry(`${OWNER.global_name} stopped cluster 1`));
    await visible(entry(new RegExp(`${OWNER.global_name} changed the layout to 2 clusters`)));
  });

  it("filters the entries by action", async () => {
    await page.getByLabel("Actions").selectOption("clusters");
    await page.waitForURL("**/activity?group=clusters");

    await visible(entry(`${OWNER.global_name} restarted cluster 0`));
    expect(await entry("signed in").count()).toBe(0);
    expect(await entry("changed the environment").count()).toBe(0);
  });
});

describe("alerts", () => {
  it("posts the alerts to a Discord webhook with the chosen mentions", async () => {
    await page.goto("/alerts");
    await page.getByRole("link", { name: "Discord notifications" }).click();

    await page.getByLabel("Webhook URL").fill(WEBHOOK_URL);
    await page.getByRole("button", { name: "@everyone" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await visible(page.getByText("Discord notifications saved"));

    await page.getByRole("button", { name: "Send a test" }).click();
    await visible(page.getByText("Test message posted"));
    expect(await webhookMessages()).toEqual([
      expect.objectContaining({
        content: "@everyone",
        embeds: [expect.objectContaining({ title: "HallMaster alerts will be posted here" })],
      }),
    ]);

    await page.goto("/clusters");
  });

  it("flags a cluster stopped outside HallMaster until it starts again", async () => {
    await page.waitForTimeout(1_500);
    execFileSync("docker", ["stop", `${BOT_ID}-1`]);

    await visible(clusterRow(page, 1).getByText("down"));

    await page.goto("/alerts");
    await visible(page.getByRole("region", { name: "Active" }).getByText("Cluster 01"));

    await page.goto("/clusters");
    await page.getByRole("button", { name: "start cluster 01" }).click();
    await visible(clusterRow(page, 1).getByText("running", { exact: true }));
    await expect
      .poll(() => clusterRow(page, 1).getByText("down").count(), { timeout: 10_000 })
      .toBe(0);

    await page.goto("/alerts");
    await visible(page.getByRole("region", { name: "History" }).getByText("Cluster 01"));

    await expect
      .poll(titles, { timeout: 10_000 })
      .toEqual(["HallMaster alerts will be posted here", "Cluster 01 is down"]);
    expect((await webhookMessages())[1].content).toBe("@everyone");
  });
});

describe("status page", () => {
  const SERVER_ID = "175928847299117063";
  let visitor: Page;

  async function reloadUntil(text: string) {
    await expect
      .poll(
        async () => {
          await visitor.reload();
          return visitor.getByText(text).count();
        },
        { timeout: 45_000, interval: 2_000 },
      )
      .toBeGreaterThan(0);
  }

  beforeAll(async () => {
    visitor = await newPage(browser);
  });

  afterAll(async () => {
    await visitor.context().close();
  });

  it("is not found until it is turned on", async () => {
    const response = await visitor.goto("/status");

    expect(response?.status()).toBe(404);
  });

  it("is turned on from the settings", async () => {
    await page.goto("/settings");
    const section = page.locator("section").filter({ hasText: "A public page for your bot" });

    await section.getByText("Public status page").click();
    await section.getByPlaceholder("Discord name").fill("E2E bot");
    await section.getByRole("button", { name: "Save the status page" }).click();
    await visible(page.getByText("Status page is online"));
  });

  it("shows every cluster operational to a visitor without a session", async () => {
    await visitor.goto("/status");

    await visible(visitor.getByRole("heading", { name: "E2E bot" }));
    await visible(visitor.getByText("All systems operational"));
    await visible(visitor.getByRole("button", { name: "Cluster 00, Shards 0–1: Online" }));
    await visible(visitor.getByRole("button", { name: "Cluster 01, Shard 2: Online" }));
    await visible(visitor.getByText("2 of 2 online · 3 of 3 shards"));
  });

  it("shows a partial outage once a cluster stops", async () => {
    execFileSync("docker", ["stop", `${BOT_ID}-1`]);

    await reloadUntil("Partial outage: 1 of 2 clusters offline");
    await visible(visitor.getByRole("button", { name: "Cluster 01, Shard 2: Offline" }));
    await visible(visitor.getByText("Shard 2 is offline"));
  });

  it("tells a visitor which shard runs their server", async () => {
    await visitor.getByLabel("Find your server").fill(SERVER_ID);

    await expect
      .poll(async () =>
        (await visitor.getByText("Your server is on").textContent())?.replace(/\s+/g, " ").trim(),
      )
      .toBe("Your server is on shard 2 (Cluster 01), which is offline.");
  });

  it("is operational again once the cluster starts", async () => {
    await page.goto("/clusters");
    await page.getByRole("button", { name: "start cluster 01" }).click();
    await visible(clusterRow(page, 1).getByText("running", { exact: true }));

    await reloadUntil("All systems operational");
    await visible(visitor.getByText("Shard 2 was offline").first());
  });
});

describe("monitoring", () => {
  it("streams the logs and stats of a cluster", async () => {
    await page.goto("/clusters");
    await clusterRow(page, 0)
      .getByRole("button", { name: /running/ })
      .click();

    await visible(page.getByText("start worker process").first());
    await visible(page.getByText(memorySample));
  });

  it("follows every open cluster through a single stream", async () => {
    const streams: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/clusters/live")) streams.push(request.url());
    });

    await clusterRow(page, 1)
      .getByRole("button", { name: /running/ })
      .click();
    for (const id of [0, 1]) {
      await visible(clusterRow(page, id).getByText("start worker process").first());
      await visible(clusterRow(page, id).getByText(memorySample));
    }

    docker("exec", `${BOT_ID}-1`, "sh", "-c", "echo hello from cluster 1 > /proc/1/fd/1");
    await visible(clusterRow(page, 1).getByText("hello from cluster 1"));
    await page.waitForTimeout(2_000);

    expect(await clusterRow(page, 1).getByText("hello from cluster 1").count()).toBe(1);
    expect(streams).toHaveLength(1);
  });

  it("sends a bulk action once even when it is clicked twice", async () => {
    await page.getByLabel("select-cluster-0").check();
    await page.getByLabel("select-cluster-1").check();

    const restart = page.getByRole("button", { name: "restart", exact: true });
    await restart.click();
    expect(await restart.isDisabled()).toBe(true);

    await visible(page.getByText("Cluster 00 successfully restarted"));
    await visible(page.getByText("Cluster 01 successfully restarted"));
    expect(await page.getByText("busy with another operation").count()).toBe(0);
  });

  it("streams the stats of every cluster and shows their history", async () => {
    await page.goto("/stats");
    await visible(page.getByText(memorySample));

    await page.getByRole("link", { name: "1h" }).click();
    await page.waitForURL("**/stats?range=1h");
    await visible(page.getByText(/^\(peak /).first());
  });
});

describe("redeploy", () => {
  it("gives the saved variables to the running clusters", async () => {
    await page.goto("/settings");
    await page.getByRole("button", { name: "Add variable" }).click();
    await expect
      .poll(() => page.getByLabel("Name").evaluateAll(names))
      .toEqual(["GREETING", "LOG_LEVEL", ""]);
    await page.getByRole("button", { name: "Remove the new variable" }).click();

    await page.getByLabel("Value of LOG_LEVEL").fill("info");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await visible(page.getByText("Environment saved"));
    await visible(page.getByText("Changes not deployed to 2 clusters"));

    await page.goto("/clusters");
    await visible(clusterRow(page, 0).getByText("outdated"));
    await visible(clusterRow(page, 1).getByText("outdated"));

    await page.goto("/settings");
    await page.getByRole("button", { name: "Redeploy clusters" }).click();
    await page.getByRole("button", { name: "Confirm action" }).click();
    await visible(page.getByText("Redeploying the clusters"));
    await page.getByText("Changes not deployed").waitFor({ state: "hidden" });

    expect(containerEnvironment(0)).toContain("LOG_LEVEL=info");
    expect(containerEnvironment(1)).toContain("LOG_LEVEL=info");

    await page.goto("/clusters");
    await visible(clusterRow(page, 0).getByText("running", { exact: true }));
    await visible(clusterRow(page, 1).getByText("running", { exact: true }));
    expect(await page.getByText("outdated").count()).toBe(0);
  });
});

describe("shard recommendation", () => {
  const warning = "Discord recommends 4 shards, the bot runs 3";

  it("warns when Discord recommends more shards than the bot runs", async () => {
    await recommendShards(4);
    await page.goto("/settings");
    await page.getByRole("textbox", { name: "Bot token" }).fill(BOT_TOKEN);
    await page.getByRole("button", { name: "Save the bot token" }).click();
    await visible(page.getByText("Token saved"));

    await page.goto("/layout");
    await visible(page.getByText(warning));

    await page.goto("/alerts");
    await visible(page.getByRole("region", { name: "Active" }).getByText(warning));
    await expect.poll(titles, { timeout: 10_000 }).toContain("Discord recommends more shards");
  });

  it("proposes the recommended shards over the same clusters and resolves the alert once saved", async () => {
    await page.goto("/layout");
    await page.getByRole("button", { name: "Use 4 shards" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.getByRole("button", { name: "Confirm action" }).click();
    await visible(page.getByText("Successfully applied layout"));
    await visible(page.getByText("Discord recommends 4 shards for this bot"));

    await page.goto("/alerts");
    await visible(page.getByRole("region", { name: "History" }).getByText(warning));
    expect(await page.getByRole("region", { name: "Active" }).getByText(warning).count()).toBe(0);

    await page.goto("/clusters");
    await visible(clusterRow(page, 0).getByText("running", { exact: true }));
    await visible(clusterRow(page, 1).getByText("running", { exact: true }));
    expect(containerEnvironment(0)).toEqual(
      expect.arrayContaining(["TOTAL_SHARDS=4", "SHARD_ID_LIST=0,1"]),
    );
    expect(containerEnvironment(1)).toContain("SHARD_ID_LIST=2,3");
  });
});

describe("resources", () => {
  it("limits the memory of the running clusters, then lifts the limit", async () => {
    await page.goto("/settings");
    const resources = page.getByRole("form", { name: "Resources" });
    const memory = resources.getByLabel("Memory limit");

    await memory.fill("256");
    await resources.getByRole("button", { name: "Save the limits" }).click();
    await visible(page.getByText("Limits applied"));

    expect(inspectContainer(0, "{{.HostConfig.Memory}} {{.HostConfig.MemorySwap}}")).toBe(
      `${256 * MB} ${256 * MB}`,
    );
    expect(inspectContainer(1, "{{.HostConfig.Memory}}")).toBe(`${256 * MB}`);

    await memory.fill("");
    await resources.getByRole("button", { name: "Save the limits" }).click();

    await expect
      .poll(() => Number(inspectContainer(1, "{{.HostConfig.Memory}}")), { timeout: 10_000 })
      .toBeGreaterThan(256 * MB);
    expect(Number(inspectContainer(0, "{{.HostConfig.Memory}}"))).toBeGreaterThan(256 * MB);
    await page.reload();
    await expect.poll(() => resources.getByLabel("Memory limit").inputValue()).toBe("");
  });
});

describe("healthcheck", () => {
  it("waits for the healthcheck of each redeployed cluster", async () => {
    await page.goto("/settings");
    await visible(page.getByText("The image has no HEALTHCHECK"));

    const healthcheck = page.getByRole("form", { name: "Healthcheck" });
    await healthcheck.getByLabel("Healthcheck command").fill("test -f /etc/nginx/nginx.conf");
    await healthcheck.getByRole("button", { name: "Save the healthcheck" }).click();
    await visible(page.getByText("Healthcheck saved"));
    await visible(page.getByText("Changes not deployed to 2 clusters"));

    await page.getByRole("button", { name: "Redeploy clusters" }).click();
    await page.getByRole("button", { name: "Confirm action" }).click();
    await visible(page.getByText("Redeploying the clusters"));
    await page.getByText("Changes not deployed").waitFor({ state: "hidden" });

    expect(inspectContainer(0, "{{json .Config.Healthcheck.Test}}")).toBe(
      '["CMD-SHELL","test -f /etc/nginx/nginx.conf"]',
    );
    expect(inspectContainer(0, "{{.State.Health.Status}}")).toBe("healthy");
    await expect.poll(() => inspectContainer(1, "{{.State.Health.Status}}")).toBe("healthy");

    await page.goto("/clusters");
    await visible(clusterRow(page, 0).getByText("running", { exact: true }));
    await visible(clusterRow(page, 1).getByText("running", { exact: true }));
  });
});

describe("networks", () => {
  const joined = (clusterId: number) =>
    inspectContainer(clusterId, "{{json .NetworkSettings.Networks}}").includes(NETWORK);

  async function setNetwork(checked: boolean) {
    const networks = page.getByRole("form", { name: "Networks" });
    await networks.getByRole("checkbox", { name: NETWORK }).setChecked(checked);
    await networks.getByRole("button", { name: "Save the networks" }).click();
    await visible(page.getByText("Changes not deployed to 2 clusters"));

    await page.getByRole("button", { name: "Redeploy clusters" }).click();
    await page.getByRole("button", { name: "Confirm action" }).click();
    await page.getByText("Changes not deployed").waitFor({ state: "hidden" });
  }

  it("connects the clusters to a network of the host, then disconnects them", async () => {
    await page.goto("/settings");

    await setNetwork(true);
    expect([joined(0), joined(1)]).toEqual([true, true]);

    await setNetwork(false);
    expect([joined(0), joined(1)]).toEqual([false, false]);
  });
});

describe("empty environment", () => {
  it("saves once the last variable is removed", async () => {
    await page.goto("/settings");
    await page.getByRole("button", { name: "Remove LOG_LEVEL" }).click();
    await page.getByRole("button", { name: "Remove GREETING" }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await visible(page.getByText("Environment saved"));

    await page.reload();
    await visible(page.getByText("No variables yet"));
  });
});

describe("bot profile", () => {
  async function setProfileStatus(status: 200 | 401 | 503) {
    const response = await fetch(`${inject("discordURL")}/test/bot-profile-status`, {
      method: "POST",
      body: String(status),
    });
    expect(response.ok).toBe(true);
  }

  it("links to Settings for an invalid token and recovers on save without reloading", async () => {
    await setProfileStatus(401);
    try {
      await page.goto("/clusters");
      await visible(page.getByText("Invalid bot token"));
      await page.getByRole("link", { name: "Update bot token" }).click();
      await page.waitForURL("**/settings");
      await visible(page.getByText("Invalid bot token"));
    } finally {
      await setProfileStatus(200);
    }

    const documentBeforeSave = await page.evaluateHandle(() => document);
    await page.getByLabel("Bot token", { exact: true }).fill(BOT_TOKEN);
    await page.getByRole("button", { name: "Save the bot token" }).click();
    await visible(page.getByText("Token saved"));
    await visible(page.getByText(BOT_PROFILE.global_name));
    expect(await documentBeforeSave.evaluate((doc) => doc === document)).toBe(true);
    await documentBeforeSave.dispose();
  });

  it("does not blame the token when Discord is unavailable", async () => {
    await setProfileStatus(503);
    try {
      await page.goto("/settings");
      await visible(page.getByText("Bot profile unavailable"));
      expect(await page.getByRole("link", { name: "Update bot token" }).count()).toBe(0);
    } finally {
      await setProfileStatus(200);
    }
  });
});

describe("deploy webhook", () => {
  it("shows a new token once, then replaces it", async () => {
    await page.goto("/settings");
    const token = page.getByLabel("Deploy webhook token");

    await page.getByRole("button", { name: "Generate a token" }).click();
    await expect.poll(() => token.inputValue(), { timeout: 5_000 }).toMatch(/^[\w-]{43}$/);
    const generated = await token.inputValue();
    await visible(page.getByText("it won't be shown again"));

    await page.getByRole("button", { name: "Regenerate webhook token" }).click();
    await page.getByRole("button", { name: "Confirm action" }).click();
    await expect.poll(() => token.inputValue(), { timeout: 5_000 }).not.toBe(generated);

    await page.reload();
    await visible(page.getByRole("button", { name: "Regenerate webhook token" }));
    expect(await token.count()).toBe(0);
  });
});

describe("proxy", () => {
  const status = () => page.getByRole("main").getByRole("status").textContent();

  it("runs the proxy once it is turned on and asks to redeploy the clusters", async () => {
    await page.goto("/proxy/settings");
    await expect.poll(status).toContain("Not running");

    await page.getByText("Send the clusters through the proxy").click();

    await expect.poll(status, { timeout: 30_000 }).toContain("Running");
    await visible(page.getByText("Changes not deployed to 2 clusters"));
    await visible(page.getByText("0 of 2 clusters deployed through the proxy"));
  });

  it("changes the global limit without restarting the proxy", async () => {
    const limit = page.getByLabel("Global limit, shared by every cluster");
    await limit.fill("120");
    await page.getByRole("button", { name: "Save the global limit" }).click();

    await page
      .getByRole("navigation", { name: "Proxy" })
      .getByRole("link", { name: "Activity" })
      .click();
    await expect.poll(() => page.getByText("max 120/s").count(), { timeout: 15_000 }).toBe(1);
    await expect.poll(status).toContain("Running");
  });

  it("removes the proxy once it is turned off", async () => {
    await page.goto("/proxy/settings");
    await page.getByText("Send the clusters through the proxy").click();

    await expect.poll(status, { timeout: 30_000 }).toContain("Not running");

    await page.goto("/proxy");
    await visible(page.getByText("Turn the proxy on to see what goes through it"));
  });
});

describe("deployments", () => {
  let webhookToken: string;
  const privateRegistry = () => page.getByRole("checkbox", { name: "Private registry" });

  beforeAll(() => {
    execFileSync("docker", ["rm", "--force", REGISTRY.name], { stdio: "ignore" });
    docker(
      "run",
      "--detach",
      "--name",
      REGISTRY.name,
      "--publish",
      `${REGISTRY.address.split(":")[1]}:5000`,
      "registry:2",
    );
    pushBotImage("v1");
    pushBotImage("v2");
  });

  afterAll(() => {
    execFileSync("docker", ["rm", "--force", REGISTRY.name], { stdio: "ignore" });
  });

  it("switches to the image pushed by the CI", async () => {
    await page.goto("/settings");
    await page.getByLabel("Container image url").fill(`${REGISTRY.address}/bot:v1`);
    await page.getByRole("button", { name: "Save the image" }).click();
    await visible(page.getByText("Image saved"));
    expect(await privateRegistry().isChecked()).toBe(false);

    await page.getByRole("button", { name: "Regenerate webhook token" }).click();
    await page.getByRole("button", { name: "Confirm action" }).click();
    const token = page.getByLabel("Deploy webhook token");
    await expect.poll(() => token.inputValue(), { timeout: 5_000 }).toMatch(/^[\w-]{43}$/);
    webhookToken = await token.inputValue();
  });

  it("shows the private registry as it was saved", async () => {
    await page.getByText("Private registry").click();
    await page.getByLabel("Username").fill("ci");
    await page.getByLabel("Password").fill("registry-password");
    await page.getByRole("button", { name: "Save the image" }).click();
    await expect.poll(() => page.getByLabel("Password").inputValue()).toBe("");
    expect(await privateRegistry().isChecked()).toBe(true);
    expect(await page.getByLabel("Username").inputValue()).toBe("ci");

    await page.getByText("Private registry").click();
    await page.getByLabel("Username").waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Save the image" }).click();
    await expect
      .poll(() => page.getByRole("button", { name: "Save the image" }).isEnabled())
      .toBe(true);
    expect(await privateRegistry().isChecked()).toBe(false);

    await page.reload();
    await visible(page.getByLabel("Container image url"));
    expect(await privateRegistry().isChecked()).toBe(false);
  });

  it("refuses a CI with a wrong token", async () => {
    const response = await fetch(`${inject("baseURL")}/api/webhooks/deploy`, {
      method: "POST",
      headers: { Authorization: "Bearer wrong", "Content-Type": "application/json" },
      body: JSON.stringify({ tag: "v1" }),
    });

    expect(response.status).toBe(401);
  });

  it("lists the tags deployed by the CI, the last one live", async () => {
    await deployFromCI(webhookToken, "v1");
    await deployFromCI(webhookToken, "v2");
    expect(containerImage(0)).toBe(`${REGISTRY.address}/bot:v2`);

    await page.goto("/deployments");
    const rows = page.getByRole("region", { name: "History" }).getByRole("listitem");
    await visible(rows.first().getByText("v2", { exact: true }));
    await visible(rows.first().getByText("live", { exact: true }));
    await visible(rows.nth(1).getByText("v1", { exact: true }));
    await visible(rows.nth(1).getByText("CI", { exact: true }));
    expect(await rows.first().getByRole("button", { name: "Roll back" }).count()).toBe(0);
  });

  it("rolls back to the first tag and shows it live again", async () => {
    const rows = page.getByRole("region", { name: "History" }).getByRole("listitem");
    await rows.nth(1).getByRole("button", { name: "Roll back" }).click();
    await rows.nth(1).getByRole("button", { name: "Confirm action" }).click();
    await visible(page.getByText("Rolling back to v1"));

    await visible(rows.first().getByText(`Rolled back by ${OWNER.global_name}`));
    await visible(rows.first().getByText("succeeded", { exact: true }));
    await visible(rows.first().getByText("live", { exact: true }));
    await visible(rows.first().getByText("v1", { exact: true }));
    expect(containerImage(0)).toBe(`${REGISTRY.address}/bot:v1`);
    expect(containerImage(1)).toBe(`${REGISTRY.address}/bot:v1`);

    await page.goto("/settings");
    await expect
      .poll(() => page.getByLabel("Container image url").inputValue())
      .toBe(`${REGISTRY.address}/bot:v1`);
  });
});

describe("session", () => {
  it("logs out", async () => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });

    await page.getByRole("button", { name: "Log out" }).click();
    await page.getByRole("button", { name: "Confirm action" }).click();
    await page.waitForURL("**/login");
    expect(errors).toEqual([]);
    await expectNoRequestLoop(page);
  });

  it("logs back in with Discord and finds the clusters", async () => {
    await discordLogin(page).click();

    await page.waitForURL("**/clusters");
    await visible(clusterRow(page, 0).getByText("running", { exact: true }));
  });
});

describe("expired session", () => {
  it("sends the user to the login page when a cluster action is refused", async () => {
    const pageErrors: Error[] = [];
    const onPageError = (error: Error) => pageErrors.push(error);
    page.on("pageerror", onPageError);

    await page.context().clearCookies({ name: "token" });
    await page.getByRole("button", { name: "stop cluster 01" }).click();

    await page.waitForURL("**/login");
    await visible(page.getByText("Unauthorized", { exact: true }));
    page.off("pageerror", onPageError);
    expect(pageErrors).toEqual([]);
  });

  it("logs back in and finds the cluster still running", async () => {
    await discordLogin(page).click();

    await page.waitForURL("**/clusters");
    await visible(clusterRow(page, 1).getByText("running", { exact: true }));
  });

  it("sends the user to the login page when a batched cluster action is refused", async () => {
    await page.getByLabel("select-cluster-1").check();
    await page.context().clearCookies({ name: "token" });
    await page.getByRole("button", { name: /^stop$/i }).click();

    await page.waitForURL("**/login");
  });

  it("logs back in after the refused batch and finds the cluster still running", async () => {
    await discordLogin(page).click();

    await page.waitForURL("**/clusters");
    await visible(clusterRow(page, 1).getByText("running", { exact: true }));
  });

  it("sends the user to the login page when the logs of another cluster are refused", async () => {
    await clusterRow(page, 0)
      .getByRole("button", { name: /running/ })
      .click();
    await visible(clusterRow(page, 0).getByText(memorySample));

    await page.context().clearCookies({ name: "token" });
    await clusterRow(page, 1)
      .getByRole("button", { name: /running/ })
      .click();

    await page.waitForURL("**/login");
  });

  it("logs back in after the refused logs", async () => {
    await discordLogin(page).click();

    await page.waitForURL("**/clusters");
  });
});

describe("viewers", () => {
  let viewer: Page;

  afterAll(async () => {
    await viewer.context().close();
  });

  it("gives a Discord account read-only access", async () => {
    await page.goto("/team");
    await page.getByLabel("Discord user ID").fill(VIEWER.id);
    await chooseRole(page, "Role", "Viewer");
    await page.getByRole("button", { name: "Add member" }).click();

    await visible(page.getByText("Viewer added, they can now log in with Discord"));
    await expect.poll(() => memberRole(page, VIEWER)).toBe("VIEWER");
  });

  it("lets the viewer look at the clusters, logs and stats without any action", async () => {
    viewer = await newPage(browser);
    await useDiscordAccount(viewer, VIEWER);
    await viewer.goto("/login");
    await discordLogin(viewer).click();
    await viewer.waitForURL("**/clusters");

    await visible(viewer.getByText("Read only"));
    await viewer.getByRole("button", { name: /running 00$/ }).click();
    await visible(viewer.getByText("start worker process").first());
    await visible(viewer.getByText(memorySample));
    expect(await viewer.getByLabel(/^select-cluster-/).count()).toBe(0);
    expect(await viewer.getByRole("button", { name: /^(start|stop|restart)/i }).count()).toBe(0);

    await viewer.goto("/stats");
    await visible(viewer.getByText(memorySample));

    await viewer.goto("/layout");
    await visible(viewer.getByText("Cluster 01"));
    for (const name of [
      "Save changes",
      "Add a cluster",
      "Add a shard",
      "Remove the cluster",
      /^Use \d+ shards$/,
    ]) {
      expect(await viewer.getByRole("button", { name }).count()).toBe(0);
    }

    await viewer.goto("/deployments");
    const history = viewer.getByRole("region", { name: "History" }).getByRole("listitem");
    await visible(history.first().getByText("live", { exact: true }));
    expect(await viewer.getByRole("button", { name: "Roll back" }).count()).toBe(0);
    await expect
      .poll(() => viewer.getByLabel("Roll back automatically when a deploy fails").isDisabled())
      .toBe(true);

    await viewer.goto("/proxy/settings");
    await visible(viewer.getByText("Global limit, shared by every cluster"));
    for (const name of ["Save the global limit", "Update the proxy"]) {
      expect(await viewer.getByRole("button", { name }).count()).toBe(0);
    }
    await expect
      .poll(() => viewer.getByLabel("Send the clusters through the proxy").isDisabled())
      .toBe(true);

    await viewer.goto("/settings");
    await visible(viewer.getByLabel("Container image url"));
    for (const name of [
      "Redeploy clusters",
      "Save the image",
      "Add variable",
      "Regenerate",
      "Save the limits",
      "Save the healthcheck",
      "Save the status page",
    ]) {
      expect(await viewer.getByRole("button", { name }).count()).toBe(0);
    }
    const healthcheck = viewer.getByRole("form", { name: "Healthcheck" });
    await visible(healthcheck.getByText("Custom command"));
    await visible(healthcheck.getByText("Only admins can see the command"));
    expect(await viewer.getByLabel("Healthcheck command").count()).toBe(0);
    expect(await viewer.getByText("test -f /etc/nginx/nginx.conf").count()).toBe(0);
    expect(await viewer.getByLabel("Bot token").count()).toBe(0);

    await viewer.goto("/alerts/notifications");
    await visible(viewer.getByText("Who gets pinged with each alert"));
    for (const name of ["Save", "Send a test", "Remove the webhook"]) {
      expect(await viewer.getByRole("button", { name }).count()).toBe(0);
    }

    await viewer.goto("/team");
    await visible(viewer.getByText("Only the owner can manage members"));
  });

  async function viewerFetch(path: string, method = "GET") {
    const cookies = await viewer.context().cookies();
    const token = cookies.find(({ name }) => name === "token")?.value;

    return fetch(`${inject("apiURL")}/api${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  it("shows the viewer the names of the variables but never their values", async () => {
    await page.goto("/settings");
    await page.getByRole("button", { name: "Add variable" }).click();
    await page.getByLabel("Name").last().fill("API_KEY");
    await page.getByLabel("Value of API_KEY").fill("kept-from-viewers");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await visible(page.getByText("Environment saved"));

    await viewer.goto("/settings");
    await visible(viewer.getByRole("list", { name: "Environment variables" }).getByText("API_KEY"));
    await visible(viewer.getByText("Only admins can see the values"));
    expect(await viewer.getByLabel("Value of API_KEY").count()).toBe(0);
    expect(await viewer.getByRole("button", { name: "Show values" }).count()).toBe(0);

    const response = await viewerFetch("/bot/environment");
    expect(await response.json()).toEqual({ variables: [{ key: "API_KEY", value: null }] });
  });

  it("refuses a change the viewer sends straight to the backend", async () => {
    const response = await viewerFetch("/clusters/1/stop", "POST");

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ message: "Viewers can't make changes" });
  });

  it("shows the actions once the owner makes the viewer an admin", async () => {
    await page.goto("/team");
    await chooseRole(page, `Role of ${VIEWER.global_name}`, "Admin");
    await visible(page.getByText(`${VIEWER.global_name} is now an admin`));

    await viewer.goto("/clusters");
    await visible(viewer.getByRole("button", { name: "stop cluster 01" }));
    expect(await viewer.getByText("Read only").count()).toBe(0);
  });

  it("shows the backend's reason when a change comes from a page opened before the switch", async () => {
    await chooseRole(page, `Role of ${VIEWER.global_name}`, "Viewer");
    await visible(page.getByText(`${VIEWER.global_name} is now a viewer`));

    await viewer.getByRole("button", { name: "stop cluster 01" }).click();
    await visible(viewer.getByText("Viewers can't make changes"));

    await viewer.reload();
    await visible(viewer.getByRole("button", { name: /running 01$/ }));
  });
});

describe("admins", () => {
  let stranger: Page;

  afterAll(async () => {
    await stranger.context().close();
  });

  it("gives another Discord account access", async () => {
    await page.goto("/team");
    await page.getByLabel("Discord user ID").fill(STRANGER.id);
    await page.getByRole("button", { name: "Add member" }).click();

    await visible(adminRow(page, STRANGER));
    await expect.poll(() => memberRole(page, STRANGER)).toBe("ADMIN");
  });

  it("shows the backend's reason when the account is already an admin", async () => {
    await page.getByLabel("Discord user ID").fill(STRANGER.id);
    await page.getByRole("button", { name: "Add member" }).click();

    await visible(page.getByText("This Discord account can already log in"));
  });

  it("adds the bot's Discord team, the read-only members as viewers", async () => {
    await page.getByRole("button", { name: "Sync", exact: true }).click();

    await visible(page.getByText("2 members of the Discord team added"));
    await expect.poll(() => memberRole(page, TEAMMATE)).toBe("ADMIN");
    await expect.poll(() => memberRole(page, READ_ONLY_TEAMMATE)).toBe("VIEWER");
    await expect.poll(() => memberRole(page, STRANGER)).toBe("ADMIN");
  });

  it("lets the new admin log in without managing the admins", async () => {
    stranger = await newPage(browser);
    await useDiscordAccount(stranger, STRANGER);

    await stranger.goto("/login");
    await discordLogin(stranger).click();
    await stranger.waitForURL("**/clusters");

    await stranger.goto("/team");
    await visible(stranger.getByText("Only the owner can manage members"));
    expect(await stranger.getByLabel("Discord user ID").count()).toBe(0);
  });

  it("hands the instance over to the admin", async () => {
    await page.getByRole("button", { name: `Make ${STRANGER.global_name} the owner` }).click();
    await page.getByRole("button", { name: "Confirm action" }).click();

    await visible(adminRow(page, STRANGER).getByText("Owner", { exact: true }));
    await visible(page.getByText("Only the owner can manage members"));
  });

  it("ends the session of a removed admin", async () => {
    await stranger.reload();
    await stranger.getByRole("button", { name: `Remove ${OWNER.global_name}` }).click();
    await stranger.getByRole("button", { name: "Confirm action" }).click();
    await expect.poll(() => adminRow(stranger, OWNER).count()).toBe(0);

    await page.goto("/clusters");
    await page.waitForURL("**/login");
  });
});
