import { goto } from "$app/navigation";
import type { Cluster, ClusterLogs, ClusterStats } from "@hallmaster/backend/schemas";
import { SvelteMap } from "svelte/reactivity";

export type ClusterFeedEvent = { id: Cluster["id"] } & (
  | { type: "logs"; logs: ClusterLogs }
  | { type: "stats"; stats: ClusterStats }
);

const logKey = ({ timestamp, content }: ClusterLogs[number]) => `${timestamp} ${content}`;

export default class ClusterFeed {
  readonly logs = new SvelteMap<Cluster["id"], ClusterLogs>();
  readonly stats = new SvelteMap<Cluster["id"], ClusterStats & { date: Date }>();

  private source: EventSource | null = null;
  private ids: Cluster["id"][] = [];
  private status = $state.raw<"open" | "connecting" | "closed">("closed");

  get connected() {
    return this.status === "open";
  }

  get loading() {
    return this.status === "connecting";
  }

  follow(ids: Cluster["id"][]) {
    this.close();
    this.ids = ids;
    this.forgetOthers(ids);

    const since = ids.map((id) => [String(id), this.logs.get(id)?.at(-1)?.timestamp ?? ""]);
    const source = new EventSource(`/api/clusters/live?${new URLSearchParams(since)}`);
    source.onopen = () => (this.status = "open");
    source.onerror = () =>
      (this.status = source.readyState === EventSource.CLOSED ? "closed" : "connecting");
    source.onmessage = ({ data }: MessageEvent<string>) => this.receive(JSON.parse(data));
    source.addEventListener("expired", () => {
      this.close();
      void goto("/login");
    });

    this.source = source;
    this.status = "connecting";
  }

  close() {
    this.source?.close();
    this.source = null;
    this.status = "closed";
  }

  async reconnect() {
    this.follow(this.ids);
  }

  private forgetOthers(ids: Cluster["id"][]) {
    for (const entries of [this.logs, this.stats]) {
      for (const id of entries.keys()) {
        if (!ids.includes(id)) entries.delete(id);
      }
    }
  }

  private receive(events: ClusterFeedEvent[]) {
    const received = new Map<Cluster["id"], ClusterLogs>();

    for (const event of events) {
      if (event.type === "stats") {
        this.stats.set(event.id, { ...event.stats, date: new Date() });
      } else {
        received.set(event.id, (received.get(event.id) ?? []).concat(event.logs));
      }
    }

    for (const [id, logs] of received) this.append(id, logs);
  }

  private append(id: Cluster["id"], logs: ClusterLogs) {
    const known = this.logs.get(id) ?? [];
    const oldest = logs[0]?.timestamp ?? "";
    const overlap = known.findLastIndex(({ timestamp = "" }) => timestamp < oldest) + 1;
    const seen = new Set(known.slice(overlap).map(logKey));
    const added = logs.filter((log) => {
      if (log.timestamp === undefined) return true;
      if (seen.has(logKey(log))) return false;
      seen.add(logKey(log));

      return true;
    });

    this.logs.set(id, known.concat(added));
  }
}
