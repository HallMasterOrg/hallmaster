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

const titles = async () => (await webhookMessages()).map(({ embeds }) => embeds[0].title);

// The memory widgets show "(0 Bytes)" until the first sample arrives.
const memorySample = /\(\d+(\.\d+)? (KB|MB|GB)\)/;

const memberRole = (page: Page, user: { username: string }) =>
  adminRow(page, user).getByRole("radio", { checked: true }).getAttribute("value");

const chooseRole = (page: Page, group: string, role: "Admin" | "Viewer") =>
  page.getByRole("radiogroup", { name: group, exact: true }).getByText(role).click();

function containerEnvironment(clusterId: number) {
  const output = execFileSync("docker", [
    "inspect",
    "--format",
    "{{json .Config.Env}}",
    `${BOT_ID}-${clusterId}`,
  ]);

  return JSON.parse(output.toString()) as string[];
}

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

    await page.waitForURL("**/clusters", { timeout: 120_000 });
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

describe("cluster actions", () => {
  it("stops a cluster and starts it again", async () => {
    const row = clusterRow(page, 1);

    await page.getByRole("button", { name: "stop cluster 01" }).click();
    await visible(row.getByText("stopped", { exact: true }));
    await visible(clusterRow(page, 0).getByText("running", { exact: true }));

    await page.getByRole("button", { name: "start cluster 01" }).click();
    await visible(row.getByText("running", { exact: true }));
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

describe("monitoring", () => {
  it("streams the logs and stats of a cluster", async () => {
    await page.goto("/clusters");
    await clusterRow(page, 0)
      .getByRole("button", { name: /running/ })
      .click();

    await visible(page.getByText("start worker process").first());
    await visible(page.getByText(memorySample));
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

describe("session", () => {
  it("logs out", async () => {
    await page.getByRole("button", { name: "Log out" }).click();
    await page.getByRole("button", { name: "Confirm action" }).click();
    await page.waitForURL("**/login");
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
    for (const name of ["Save changes", "Add a cluster", "Add a shard", "Remove the cluster"]) {
      expect(await viewer.getByRole("button", { name }).count()).toBe(0);
    }

    await viewer.goto("/settings");
    await visible(viewer.getByLabel("Container image url"));
    for (const name of ["Redeploy clusters", "Save the image", "Add variable", "Regenerate"]) {
      expect(await viewer.getByRole("button", { name }).count()).toBe(0);
    }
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
