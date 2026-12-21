import { expect, test } from "@playwright/test";

function archive(count: number) {
  return {
    id: "DEMO", name: "测试对局", day: 2, winner: "good", winningReason: "测试结束",
    rules: { maxDays: 4 }, seats: [], replayVerified: true, actionCount: count,
    publicEvents: Array.from({ length: count }, (_, i) => ({
      id: String(i), sequence: i + 1, day: i < 10 ? 1 : 2, phase: "day_speech",
      type: "speech", message: i === 3 || i === 12 ? "关键发言" : "公开事件 " + i,
    })),
  };
}

test("search jumps in the full replay without filtering or reordering the timeline", async ({ page }) => {
  await page.route("**/api/replays/DEMO", route => route.fulfill({ json: archive(24) }));
  await page.goto("/replays/DEMO");
  const slider = page.getByLabel("复盘进度");
  await expect(slider).toHaveValue("23");
  const search = page.getByLabel("搜索公开事件");
  await search.fill("关键发言");
  await expect(page.getByText("2 条匹配")).toBeVisible();
  await search.press("Enter");
  await expect(slider).toHaveValue("3");
  await page.getByText("上一处").click();
  await expect(slider).toHaveValue("12");
  await expect(page.locator(".replay-events article")).toHaveCount(13);
  await expect(page.locator(".replay-events article.current")).toBeInViewport();
  await page.getByText("下一条").click();
  await expect(slider).toHaveValue("13");
  await page.getByText("上一条").click();
  await expect(slider).toHaveValue("12");
  await search.fill("不存在的内容");
  await expect(page.getByText("下一处")).toBeDisabled();
  await page.getByLabel("播放速度").selectOption("4");
  await page.getByRole("button", { name: "播放", exact: true }).click();
  await expect(slider).toHaveValue("23", { timeout: 7000 });
  await expect(page.getByRole("button", { name: "播放", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("retry recovers from a load error and an empty timeline stays stopped", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/replays/DEMO", route => route.fulfill(
    ++calls === 1 ? { status: 503, json: { error: "稍后再试" } } : { json: archive(0) }
  ));
  await page.goto("/replays/DEMO");
  await page.getByText("重新加载").click();
  await expect(page.getByText("无公开事件")).toBeVisible();
  await expect(page.getByLabel("从头播放")).toBeDisabled();
  await expect(page.getByLabel("复盘进度")).toBeDisabled();
});

test("history still loads when model statistics fail and ignores late pages from another scope", async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const match = { ...archive(0), endedAt: "2026-01-01T00:00:00Z", myResults: [] };
  await page.route("**/api/models?*", route => route.fulfill({ status: 503, json: {} }));
  await page.route("**/api/history?*", async route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.has("cursor")) await pending;
    const mine = params.get("scope") === "mine";
    const name = mine ? "我的历史" : params.has("cursor") ? "延迟返回的历史" : "第一场";
    await route.fulfill({ json: { matches: [{ ...match, id: name, name }], nextCursor: mine ? null : "next" } });
  });
  await page.goto("/history");
  await expect(page.getByText("第一场", { exact: true })).toBeVisible();
  const requested = page.waitForRequest(/cursor=next/);
  await page.getByText("加载更早对局").click();
  await requested;
  await page.getByText("我的对局", { exact: true }).click();
  await expect(page.getByText("我的历史", { exact: true })).toBeVisible();
  const received = page.waitForResponse(/cursor=next/);
  release();
  await received;
  await expect(page.getByText("延迟返回的历史", { exact: true })).toHaveCount(0);
  await expect(page.getByText("加载更早对局")).toHaveCount(0);
});
