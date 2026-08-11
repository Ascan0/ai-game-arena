import { expect, test } from "@playwright/test";

test("public pages render with a nonce-based CSP", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: /把一句想法/ })).toBeVisible();
  const policy = response?.headers()["content-security-policy"] ?? "";
  expect(policy).toMatch(/script-src[^;]*'nonce-[^']+'/);
  await expect(page.locator("script[nonce]").first()).toBeAttached();
});

test("room creation exposes strict aggregate and per-turn token controls", async ({ page }) => {
  await page.goto("/rooms/new");
  await expect(page.getByRole("heading", { name: /12 人圆桌/ })).toBeVisible();
  await expect(page.getByLabel("累计 Token 硬上限")).toHaveValue("2000000");
  await expect(page.getByLabel("单次输出 Token 上限")).toHaveValue("900");
});

test("health and readiness stay intentionally minimal", async ({ request }) => {
  const health = await request.get("/api/health");
  expect(health.ok()).toBeTruthy();
  expect(await health.json()).toEqual(expect.objectContaining({ ok: true, service: "ai-game-arena" }));
  const ready = await request.get("/api/ready");
  expect(ready.ok()).toBeTruthy();
  expect(await ready.json()).toEqual(expect.objectContaining({ ok: true, service: "ai-game-arena" }));
});
