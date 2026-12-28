import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#lib/env", () => ({ default: { APP_VERSION: "0.1.0", UPDATE_CHECK: true } }));

const HOUR = 60 * 60_000;
const url = "https://github.com/HallMasterOrg/hallmaster/releases/tag/v0.2.0";
const fetchMock = vi.fn<typeof fetch>();

let UpdateService: typeof import("#services/update.service").default;

function givenLatest(tag: string) {
  fetchMock.mockImplementation(() =>
    Promise.resolve(Response.json({ tag_name: tag, html_url: url })),
  );
}

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetchMock.mockReset();
  ({ default: UpdateService } = await import("#services/update.service"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function availableFor(current: string, tag: string) {
  const { default: settings } = await import("#lib/env");
  settings.APP_VERSION = current;
  givenLatest(tag);

  return (await UpdateService.get()).available;
}

describe("UpdateService.get", () => {
  it.each([
    ["0.1.0", "v0.2.0"],
    ["0.9.0", "v0.10.0"],
    ["0.2.0-rc.1", "v0.2.0"],
  ])("offers a newer version to %s: %s", async (current, tag) => {
    expect(await availableFor(current, tag)).toEqual({ version: tag.slice(1), url });
  });

  it.each([
    ["0.2.0", "v0.2.0"],
    ["0.10.0", "v0.9.0"],
    ["0.3.0-rc.1", "v0.2.0"],
  ])("offers nothing to %s: %s", async (current, tag) => {
    expect(await availableFor(current, tag)).toBeNull();
  });

  it("asks GitHub once every 6 hours", async () => {
    givenLatest("v0.2.0");

    await Promise.all([UpdateService.get(), UpdateService.get()]);
    vi.setSystemTime(Date.now() + 5 * HOUR);
    await UpdateService.get();
    expect(fetchMock).toHaveBeenCalledOnce();

    vi.setSystemTime(Date.now() + HOUR);
    await UpdateService.get();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("offers nothing when GitHub cannot be reached, then tries again after 30 minutes", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    expect((await UpdateService.get()).available).toBeNull();
    await UpdateService.get();
    expect(fetchMock).toHaveBeenCalledOnce();

    vi.setSystemTime(Date.now() + HOUR / 2);
    expect(await availableFor("0.1.0", "v0.2.0")).toEqual({ version: "0.2.0", url });
  });

  it.each([
    ["it was built from the source", { APP_VERSION: null }],
    ["the check is turned off", { UPDATE_CHECK: false }],
  ])("does not contact GitHub when %s", async (_, settings) => {
    const { default: fresh } = await import("#lib/env");
    Object.assign(fresh, { APP_VERSION: "0.1.0", UPDATE_CHECK: true }, settings);

    expect((await UpdateService.get()).available).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
