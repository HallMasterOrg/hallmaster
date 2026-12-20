import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import BotRepository from "#repositories/bot.repository";
import AlertService from "#services/alert.service";
import DiscordService from "#services/discord.service";
import ShardRecommendationService from "#services/shard-recommendation.service";

vi.mock("#repositories/bot.repository", () => ({
  default: { findFirstToken: vi.fn() },
}));

vi.mock("#services/alert.service", () => ({
  default: { shardsRecommended: vi.fn() },
}));

vi.mock("#services/discord.service", () => ({
  default: { getGatewayBot: vi.fn() },
}));

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function givenToken(token: string | null) {
  vi.mocked(BotRepository.findFirstToken).mockResolvedValue(token === null ? null : { token });
}

function givenRecommendation(shards: number) {
  vi.mocked(DiscordService.getGatewayBot).mockResolvedValue({ shards });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  ShardRecommendationService.forget();
  vi.mocked(AlertService.shardsRecommended).mockResolvedValue();
  givenToken("token");
  givenRecommendation(4);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("cached recommendation", () => {
  it("asks Discord once and answers from the cache for six hours", async () => {
    expect(await ShardRecommendationService.get()).toEqual({ shards: 4 });

    givenRecommendation(6);
    vi.advanceTimersByTime(5 * HOUR);

    expect(await ShardRecommendationService.get()).toEqual({ shards: 4 });
    expect(DiscordService.getGatewayBot).toHaveBeenCalledOnce();
  });

  it("asks Discord again once the cache is six hours old", async () => {
    await ShardRecommendationService.get();

    givenRecommendation(6);
    vi.advanceTimersByTime(6 * HOUR);

    expect(await ShardRecommendationService.get()).toEqual({ shards: 6 });
    expect(DiscordService.getGatewayBot).toHaveBeenCalledTimes(2);
  });

  it("asks Discord again when the token changed", async () => {
    await ShardRecommendationService.get();

    givenToken("new.token");
    await ShardRecommendationService.get();

    expect(DiscordService.getGatewayBot).toHaveBeenLastCalledWith("new.token");
  });

  it("shares one Discord request between simultaneous reads", async () => {
    await Promise.all([ShardRecommendationService.get(), ShardRecommendationService.get()]);

    expect(DiscordService.getGatewayBot).toHaveBeenCalledOnce();
  });

  it("uses the recommendation read while checking a token", async () => {
    ShardRecommendationService.remember("token", 3);

    expect(await ShardRecommendationService.get()).toEqual({ shards: 3 });
    expect(DiscordService.getGatewayBot).not.toHaveBeenCalled();
  });

  it("answers even when the alert cannot be updated", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(AlertService.shardsRecommended).mockRejectedValue(new Error("database down"));

    expect(await ShardRecommendationService.get()).toEqual({ shards: 4 });
    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
  });

  it("drops a Discord answer that arrives after the bot is gone", async () => {
    let answer = (_shards: { shards: number }) => {};
    vi.mocked(DiscordService.getGatewayBot).mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );

    const read = ShardRecommendationService.get();
    await vi.waitFor(() => expect(DiscordService.getGatewayBot).toHaveBeenCalled());
    ShardRecommendationService.forget();
    answer({ shards: 4 });
    await read;

    await ShardRecommendationService.check();

    expect(AlertService.shardsRecommended).not.toHaveBeenCalled();
  });

  it("refuses the read before a bot is registered", async () => {
    givenToken(null);

    await expect(ShardRecommendationService.get()).rejects.toMatchObject({ status: 404 });
  });
});

describe("alert check", () => {
  it("checks the alert with each new recommendation", async () => {
    await ShardRecommendationService.get();
    await ShardRecommendationService.get();

    expect(AlertService.shardsRecommended).toHaveBeenCalledExactlyOnceWith(4);
  });

  it("checks the alert again with the cached recommendation after a layout change", async () => {
    await ShardRecommendationService.get();

    await ShardRecommendationService.check();

    expect(AlertService.shardsRecommended).toHaveBeenCalledTimes(2);
    expect(DiscordService.getGatewayBot).toHaveBeenCalledOnce();
  });

  it("checks nothing while no recommendation is known", async () => {
    await ShardRecommendationService.check();

    expect(AlertService.shardsRecommended).not.toHaveBeenCalled();
  });
});

describe("refresh", () => {
  it("refreshes at startup and every six hours", async () => {
    const stop = ShardRecommendationService.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(DiscordService.getGatewayBot).toHaveBeenCalledOnce();

    givenRecommendation(6);
    await vi.advanceTimersByTimeAsync(6 * HOUR);
    stop();

    expect(DiscordService.getGatewayBot).toHaveBeenCalledTimes(2);
    expect(AlertService.shardsRecommended).toHaveBeenLastCalledWith(6);
  });

  it("tries again after 5 minutes, then waits twice as long after each failure", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(DiscordService.getGatewayBot)
      .mockRejectedValueOnce(new Error("unreachable"))
      .mockRejectedValueOnce(new Error("unreachable"));

    const stop = ShardRecommendationService.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(DiscordService.getGatewayBot).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(9 * MINUTE);
    expect(DiscordService.getGatewayBot).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(MINUTE);
    stop();

    expect(DiscordService.getGatewayBot).toHaveBeenCalledTimes(3);
    expect(error).toHaveBeenCalledTimes(2);
    expect(await ShardRecommendationService.get()).toEqual({ shards: 4 });
  });

  it("stops refreshing once stopped", async () => {
    const stop = ShardRecommendationService.start();
    await vi.advanceTimersByTimeAsync(0);
    stop();

    await vi.advanceTimersByTimeAsync(12 * HOUR);

    expect(DiscordService.getGatewayBot).toHaveBeenCalledOnce();
  });

  it("forgets the recommendation once the bot is gone", async () => {
    await ShardRecommendationService.get();
    givenToken(null);

    await ShardRecommendationService.refresh();
    await ShardRecommendationService.check();

    expect(DiscordService.getGatewayBot).toHaveBeenCalledOnce();
    expect(AlertService.shardsRecommended).toHaveBeenCalledOnce();
  });
});
