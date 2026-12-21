const GUILD_ID_PATTERN = /^\d{17,20}$/;

export function isGuildId(value: string) {
  return GUILD_ID_PATTERN.test(value);
}

export function shardOf(guildId: string, totalShards: number) {
  if (!isGuildId(guildId) || totalShards < 1) return null;

  return Number((BigInt(guildId) >> 22n) % BigInt(totalShards));
}

export function shardRanges(shardIds: number[]) {
  const ranges: [number, number][] = [];

  for (const id of shardIds.toSorted((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last !== undefined && id <= last[1] + 1) {
      last[1] = Math.max(last[1], id);
    } else {
      ranges.push([id, id]);
    }
  }

  const text = ranges.map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`)).join(", ");

  return `${shardIds.length === 1 ? "Shard" : "Shards"} ${text}`;
}
