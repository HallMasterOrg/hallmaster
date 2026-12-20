import { describe, expect, it } from "vitest";

import { isGuildId, shardOf, shardRanges } from "#lib/shards";

describe("shard lookup", () => {
  it.each([
    ["81384788765712384", 1, 0],
    ["81384788765712384", 3, 1],
    ["1234567890123456789", 16, 7],
    ["1234567890123456789", 7, 1],
    ["9007199254740993000", 10, 0],
  ])("finds the shard of server %s among %i shards", (guildId, totalShards, shard) => {
    expect(shardOf(guildId, totalShards)).toBe(shard);
  });

  it("keeps the precision of ids above the safe integers", () => {
    expect(Number.isSafeInteger(Number("1234567890123456789"))).toBe(false);
    expect(shardOf("1234567890123456789", 16)).toBe(7);
  });

  it.each([["abc"], ["123"], ["-81384788765712384"], ["81384788765712384.5"], [""]])(
    "refuses %j",
    (guildId) => {
      expect(isGuildId(guildId)).toBe(false);
      expect(shardOf(guildId, 4)).toBeNull();
    },
  );

  it("needs at least one shard", () => {
    expect(shardOf("81384788765712384", 0)).toBeNull();
  });
});

describe("shard ranges", () => {
  it.each([
    [[4], "Shard 4"],
    [[4, 5, 6, 7], "Shards 4–7"],
    [[9, 4, 5, 6, 7], "Shards 4–7, 9"],
    [[0, 2], "Shards 0, 2"],
  ])("writes %j as %s", (shardIds, text) => {
    expect(shardRanges(shardIds)).toBe(text);
  });
});
