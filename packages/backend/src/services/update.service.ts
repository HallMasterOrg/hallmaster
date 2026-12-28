import env from "#lib/env";
import { GitHubReleaseSchema, type Update } from "#schemas/update.schema";

type Release = NonNullable<Update["available"]>;

const LATEST_RELEASE_URL = "https://api.github.com/repos/HallMasterOrg/hallmaster/releases/latest";
const CHECK_INTERVAL = 6 * 60 * 60_000;
const RETRY_INTERVAL = 30 * 60_000;

export default class UpdateService {
  private static latest: Promise<Release | null> | undefined;
  private static expiresAt = 0;

  private static async fetchLatest(): Promise<Release | null> {
    try {
      const response = await fetch(LATEST_RELEASE_URL, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "HallMaster" },
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) throw new Error(`GitHub answered ${response.status}`);

      const release = GitHubReleaseSchema.parse(await response.json());

      return { version: release.tag_name.replace(/^v/, ""), url: release.html_url };
    } catch (error) {
      this.expiresAt = Date.now() + RETRY_INTERVAL;
      console.error("Could not check for a new version of HallMaster", error);

      return null;
    }
  }

  private static getLatest() {
    if (this.latest === undefined || Date.now() >= this.expiresAt) {
      this.expiresAt = Date.now() + CHECK_INTERVAL;
      this.latest = this.fetchLatest();
    }

    return this.latest;
  }

  private static isNewer(version: string, current: string) {
    const order = version.localeCompare(current.split("-")[0], "en", { numeric: true });

    return order > 0 || (order === 0 && current.includes("-"));
  }

  public static async get(): Promise<Update> {
    const current = env.APP_VERSION;
    if (current === null || !env.UPDATE_CHECK) return { current, available: null };

    const latest = await this.getLatest();

    return {
      current,
      available: latest !== null && this.isNewer(latest.version, current) ? latest : null,
    };
  }
}
