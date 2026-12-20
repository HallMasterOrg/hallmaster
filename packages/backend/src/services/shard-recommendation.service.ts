import { NotFoundException } from "#exceptions/http-exceptions";
import type { Bot } from "#prisma/client";
import BotRepository from "#repositories/bot.repository";
import type { RecommendedShards } from "#schemas/bot.schema";

import AlertService from "./alert.service";
import DiscordService from "./discord.service";

type Recommendation = { token: Bot["token"]; shards: number; fetchedAt: number };

const REFRESH_INTERVAL = 6 * 60 * 60_000;
const RETRY_DELAY = 5 * 60_000;

export default class ShardRecommendationService {
  private static cached: Recommendation | null = null;
  private static inflight: { token: Bot["token"]; shards: Promise<number> } | null = null;

  private static report(error: unknown) {
    console.error("Could not refresh the shards recommended by Discord", error);
  }

  private static alert(shards: number) {
    AlertService.shardsRecommended(shards).catch((error: unknown) => {
      console.error("Could not update the alert about the recommended shards", error);
    });
  }

  private static fetch(token: Bot["token"]) {
    if (this.inflight?.token === token) return this.inflight.shards;

    const request = DiscordService.getGatewayBot(token)
      .then(({ shards }) => {
        if (this.inflight?.shards === request) this.remember(token, shards);

        return shards;
      })
      .finally(() => {
        if (this.inflight?.shards === request) this.inflight = null;
      });
    this.inflight = { token, shards: request };

    return request;
  }

  public static remember(token: Bot["token"], shards: number) {
    this.cached = { token, shards, fetchedAt: Date.now() };
    this.alert(shards);
  }

  public static forget() {
    this.cached = null;
    this.inflight = null;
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
    let failures = 0;
    let stopped = false;
    let timer: NodeJS.Timeout | undefined;

    const refresh = async () => {
      try {
        await this.refresh();
        failures = 0;
      } catch (error) {
        failures++;
        this.report(error);
      }

      if (stopped) return;

      const delay =
        failures === 0
          ? REFRESH_INTERVAL
          : Math.min(RETRY_DELAY * 2 ** (failures - 1), REFRESH_INTERVAL);
      timer = setTimeout(() => void refresh(), delay);
    };

    void refresh();

    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }
}
