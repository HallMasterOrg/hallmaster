const DAY_MILLISECONDS = 86_400_000;

const weekday = new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric" });
const full = new Intl.DateTimeFormat("en", { dateStyle: "full" });

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export default function formatDay(date: Date, now = new Date()) {
  const days = Math.round((startOfDay(now) - startOfDay(date)) / DAY_MILLISECONDS);

  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";

  return date.getFullYear() === now.getFullYear() ? weekday.format(date) : full.format(date);
}
