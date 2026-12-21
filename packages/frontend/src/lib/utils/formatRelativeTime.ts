const units = [
  { unit: "day", milliseconds: 86_400_000 },
  { unit: "hour", milliseconds: 3_600_000 },
  { unit: "minute", milliseconds: 60_000 },
  { unit: "second", milliseconds: 1_000 },
] as const;

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

export default function formatRelativeTime(date: number, now: number) {
  const elapsed = date - now;
  const { unit, milliseconds } = units.find(
    ({ milliseconds }) => Math.abs(elapsed) >= milliseconds,
  ) ?? { unit: "second", milliseconds: 1_000 };

  return relative.format(Math.trunc(elapsed / milliseconds), unit);
}
