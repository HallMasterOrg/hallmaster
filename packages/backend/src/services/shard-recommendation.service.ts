import { NotFoundException } from "#exceptions/http-exceptions";
import type { Bot } from "#prisma/client";
import BotRepository from "#repositories/bot.repository";
import type { RecommendedShards } from "#schemas/bot.schema";

import AlertService from "./alert.service";
import DiscordService from "./discord.service";

type Recommendation = { token: Bot["token"]; shards: number; fetchedAt: number };

const REFRESH_INTERVAL = 6 * 60 * 60_000;

export default class ShardRecommendationService {
  private static cached: Recommendation | null = null;
  private static inflight: { token: Bot["token"]; shards: Promise<number> } | null = null;

  private static report(error: unknown) {
    console.error("Could not refresh the shards recommended by Discord", error);
  }

  private static fetch(token: Bot["token"]) {
    if (this.inflight?.token === token) return this.inflight.shards;

    const request = DiscordService.getGatewayBot(token)
      .then(async ({ shards }) => {
        await this.remember(token, shards);

        return shards;
      })
      .finally(() => {
        if (this.inflight?.shards === request) this.inflight = null;
      });
    this.inflight = { token, shards: request };

    return request;
  }

  public static async remember(token: Bot["token"], shards: number) {
    this.cached = { token, shards, fetchedAt: Date.now() };
    await AlertService.shardsRecommended(shards);
  }

  public static forget() {
    this.cached = null;
  }

  public static async get(): Promise<RecommendedShards> {
    const bot = await BotRepository.findFirstToken();
    if (bot === null) throw new NotFoundException({ message: "Bot not found" });

    const { cached } = this;
    if (cached?.token === bot.token && Date.now() - cached.fetchedAt < REFRESH_INTERVAL) {
      return { shards: cached.shards };
    }

    return { shards: await this.fetch(bot.token) };
  }

  public static async refresh() {
    const bot = await BotRepository.findFirstToken();
    if (bot === null) {
      this.forget();
      return;
    }

    await this.fetch(bot.token);
  }

  public static async check() {
    if (this.cached === null) return;

    await AlertService.shardsRecommended(this.cached.shards);
  }

  public static start() {
    const refresh = () => {
      this.refresh().catch((error: unknown) => this.report(error));
    };
    const interval = setInterval(refresh, REFRESH_INTERVAL);

    refresh();

    return () => clearInterval(interval);
  }
}
