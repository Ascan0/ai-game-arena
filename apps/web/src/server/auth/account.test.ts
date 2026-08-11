import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  confirmEmailVerification,
  confirmPasswordReset,
  deleteAccount,
  hashPassword,
  listAccountSessions,
  loginAccount,
  registerAccount,
  requestPasswordReset,
  revokeOtherAccountSessions,
  verifyPassword,
} from "./account";
import { setAccountEmailDeliveryForTests, type AccountEmail } from "./email";
import { createFileAuthRepository, createMemoryAuthRepository, setAuthRepositoryForTests } from "./repository";
import { deleteCurrentSession, ensureGuestSession, getOptionalSession } from "./session";
import { exportAccountData } from "./privacy";
import { createMemoryRoomRepository, setRoomRepositoryForTests } from "../rooms/repository";
import { createMemoryRulePackageRepository, setRulePackageRepositoryForTests } from "../rules/repository";
import { createMemorySeriesRepository, setSeriesRepositoryForTests } from "../series/repository";
import { POST as registerRoute } from "../../app/api/auth/register/route";

function request(cookie?: string, userAgent = "Mozilla/5.0 Chrome/126.0 Macintosh") {
  return new Request("http://localhost/api/auth/register", {
    method: "POST",
    headers: {
      ...(cookie ? { cookie } : {}),
      "user-agent": userAgent,
    },
  });
}

function registrationRequest(input: { displayName: string; email: string; password: string }) {
  return new Request("http://localhost/api/auth/register", {
    method: "POST",
    headers: {
      origin: "http://localhost",
      "content-type": "application/json",
      "x-ai-arena-action": "1",
      "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 1}`,
    },
    body: JSON.stringify(input),
  });
}

describe("account credentials and session rotation", () => {
  let messages: AccountEmail[];

  async function registerAndConfirm(
    guest: Awaited<ReturnType<typeof ensureGuestSession>>,
    input: { displayName: string; email: string; password: string },
  ) {
    await registerAccount(request(`ai_arena_session=${guest.newToken}`), guest, input);
    const token = new URL(messages.at(-1)!.text.match(/https?:\/\/\S+/)![0]).hash.slice(1);
    return confirmEmailVerification(request(`ai_arena_session=${guest.newToken}`), { token });
  }

  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("SESSION_COOKIE_SECURE", "false");
    setAuthRepositoryForTests(createMemoryAuthRepository());
    setRoomRepositoryForTests(createMemoryRoomRepository());
    setRulePackageRepositoryForTests(createMemoryRulePackageRepository());
    setSeriesRepositoryForTests(createMemorySeriesRepository());
    messages = [];
    setAccountEmailDeliveryForTests({ send: async (message) => { messages.push(message); } });
  });

  afterEach(() => {
    setAccountEmailDeliveryForTests(undefined);
    vi.unstubAllEnvs();
  });

  it("hashes passwords with scrypt and verifies without storing plaintext", async () => {
    const encoded = await hashPassword("correct horse battery staple");
    expect(encoded).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(encoded).not.toContain("correct horse");
    await expect(verifyPassword("correct horse battery staple", encoded)).resolves.toBe(true);
    await expect(verifyPassword("wrong password", encoded)).resolves.toBe(false);
    await expect(verifyPassword("wrong password", undefined)).resolves.toBe(false);
  });

  it("upgrades a guest in place and rotates the session without losing user identity", async () => {
    const guest = await ensureGuestSession(request());
    const account = await registerAndConfirm(guest, {
      displayName: "圆桌玩家",
      email: `player-${crypto.randomUUID()}@example.com`,
      password: "a secure password 123",
    });

    expect(account.auth.kind).toBe("account");
    expect(account.auth.userId).toBe(guest.auth.userId);
    expect(account.newToken).not.toBe(guest.newToken);

    const oldSession = await getOptionalSession(request(`ai_arena_session=${guest.newToken}`));
    const restored = await getOptionalSession(request(`ai_arena_session=${account.newToken}`));
    expect(oldSession).toBeNull();
    expect(restored?.userId).toBe(guest.auth.userId);
    expect(restored?.displayName).toBe("圆桌玩家");
  });

  it("supports cross-device login and revoking all other sessions", async () => {
    const email = `devices-${crypto.randomUUID()}@example.com`;
    const guest = await ensureGuestSession(request());
    const account = await registerAndConfirm(guest, {
      displayName: "多设备玩家",
      email,
      password: "a secure password 123",
    });
    const second = await loginAccount(request(undefined, "Mozilla/5.0 iPhone Safari/605.1"), {
      email,
      password: "a secure password 123",
    });

    const sessions = await listAccountSessions(second.auth);
    expect(sessions).toHaveLength(2);
    expect(sessions.some((session) => session.current && session.device.includes("iOS"))).toBe(true);
    await expect(revokeOtherAccountSessions(second.auth)).resolves.toBe(1);
    await expect(listAccountSessions(second.auth)).resolves.toHaveLength(1);
    await expect(getOptionalSession(request(`ai_arena_session=${account.newToken}`))).resolves.toBeNull();
  });

  it("verifies email with a hashed single-use token", async () => {
    const email = `verify-${crypto.randomUUID()}@example.com`;
    const guest = await ensureGuestSession(request());
    await registerAccount(request(`ai_arena_session=${guest.newToken}`), guest, { displayName: "验证玩家", email, password: "a secure password 123" });
    expect((await getOptionalSession(request(`ai_arena_session=${guest.newToken}`)))?.kind).toBe("guest");
    expect(messages).toHaveLength(1);
    const token = new URL(messages[0].text.match(/https?:\/\/\S+/)![0]).hash.slice(1);
    const verified = await confirmEmailVerification(request(), { token });
    expect(verified.auth.emailVerified).toBe(true);
    await expect(confirmEmailVerification(request(), { token })).rejects.toThrow("验证链接无效或已过期");
  });

  it("accepts existing-email registration requests without revealing or replacing the account", async () => {
    const email = `private-${crypto.randomUUID()}@example.com`;
    const ownerGuest = await ensureGuestSession(request());
    await registerAndConfirm(ownerGuest, { displayName: "原账号", email, password: "owner password 12345" });
    messages = [];

    const attackerGuest = await ensureGuestSession(request(undefined, "Attacker browser"));
    await expect(registerAccount(request(`ai_arena_session=${attackerGuest.newToken}`), attackerGuest, {
      displayName: "探测者",
      email,
      password: "attacker password 12345",
    })).resolves.toBeUndefined();

    expect(messages).toHaveLength(1);
    expect(messages[0].text).not.toMatch(/https?:\/\//);
    await expect(loginAccount(request(), { email, password: "owner password 12345" })).resolves.toMatchObject({ auth: { kind: "account" } });
    await expect(loginAccount(request(), { email, password: "attacker password 12345" })).rejects.toThrow("邮箱或密码不正确");
  });

  it("returns the same 202 contract for existing and available registration emails", async () => {
    const existingEmail = `route-existing-${crypto.randomUUID()}@example.com`;
    const ownerGuest = await ensureGuestSession(request());
    await registerAndConfirm(ownerGuest, { displayName: "路由账号", email: existingEmail, password: "owner password 12345" });

    const existingResponse = await registerRoute(registrationRequest({
      displayName: "请求账号",
      email: existingEmail,
      password: "candidate password 12345",
    }));
    const availableResponse = await registerRoute(registrationRequest({
      displayName: "请求账号",
      email: `route-new-${crypto.randomUUID()}@example.com`,
      password: "candidate password 12345",
    }));

    expect(existingResponse.status).toBe(202);
    expect(availableResponse.status).toBe(202);
    await expect(existingResponse.json()).resolves.toEqual({ accepted: true });
    await expect(availableResponse.json()).resolves.toEqual({ accepted: true });
    expect(existingResponse.headers.get("set-cookie")).toContain("ai_arena_session=");
    expect(availableResponse.headers.get("set-cookie")).toContain("ai_arena_session=");
  });

  it("resets the password once and revokes every existing session", async () => {
    const email = `reset-${crypto.randomUUID()}@example.com`;
    const guest = await ensureGuestSession(request());
    const account = await registerAndConfirm(guest, { displayName: "重置玩家", email, password: "old password 12345" });
    messages = [];
    await requestPasswordReset(request(), { email });
    const token = new URL(messages[0].text.match(/https?:\/\/\S+/)![0]).hash.slice(1);
    await confirmPasswordReset(request(), { token, password: "new password 67890" });
    await expect(getOptionalSession(request(`ai_arena_session=${account.newToken}`))).resolves.toBeNull();
    await expect(loginAccount(request(), { email, password: "old password 12345" })).rejects.toThrow("邮箱或密码不正确");
    await expect(loginAccount(request(), { email, password: "new password 67890" })).resolves.toMatchObject({ auth: { kind: "account" } });
    await expect(confirmPasswordReset(request(), { token, password: "another password 999" })).rejects.toThrow("重置链接无效或已过期");
  });

  it("exports account data without credential material and deletes authentication data", async () => {
    const email = `privacy-${crypto.randomUUID()}@example.com`;
    const guest = await ensureGuestSession(request());
    const account = await registerAndConfirm(guest, { displayName: "隐私玩家", email, password: "privacy password 123" });
    const exported = await exportAccountData(account.auth);
    const serialized = JSON.stringify(exported);
    expect(serialized).toContain(email);
    expect(serialized).not.toContain("passwordHash");
    expect(serialized).not.toContain(account.newToken!);
    await deleteAccount(account.auth, { password: "privacy password 123", confirmation: "DELETE" });
    await expect(getOptionalSession(request(`ai_arena_session=${account.newToken}`))).resolves.toBeNull();
    await expect(loginAccount(request(), { email, password: "privacy password 123" })).rejects.toThrow("邮箱或密码不正确");
  });

  it("keeps a guest identity recoverable when signing into an existing account", async () => {
    const email = `restore-${crypto.randomUUID()}@example.com`;
    const ownerGuest = await ensureGuestSession(request());
    await registerAndConfirm(ownerGuest, {
      displayName: "已有账号",
      email,
      password: "a secure password 123",
    });

    const roomGuest = await ensureGuestSession(request(undefined, "Guest room browser"));
    const loginRequest = request(`ai_arena_session=${roomGuest.newToken}`, "Guest room browser");
    const account = await loginAccount(loginRequest, { email, password: "a secure password 123" });
    expect(account.backupGuestToken).toBe(roomGuest.newToken);
    await expect(getOptionalSession(request(`ai_arena_session=${roomGuest.newToken}`))).resolves.toMatchObject({
      userId: roomGuest.auth.userId,
      kind: "guest",
    });

    const restored = await deleteCurrentSession(request(
      `ai_arena_session=${account.newToken}; ai_arena_guest_backup=${account.backupGuestToken}`,
    ));
    expect(restored).toBe(roomGuest.newToken);
    await expect(getOptionalSession(request(`ai_arena_session=${restored}`))).resolves.toMatchObject({
      userId: roomGuest.auth.userId,
      kind: "guest",
    });
  });

  it("persists only credential derivations and opaque session hashes", async () => {
    const directory = await mkdtemp(join(tmpdir(), "ai-arena-account-"));
    const path = join(directory, "auth.json");
    const password = "never store this password 123";
    try {
      setAuthRepositoryForTests(createFileAuthRepository(path));
      const guest = await ensureGuestSession(request());
      const account = await registerAndConfirm(guest, {
        displayName: "文件账号",
        email: `file-${crypto.randomUUID()}@example.com`,
        password,
      });
      const raw = await readFile(path, "utf8");
      expect(raw).not.toContain(password);
      expect(raw).not.toContain(guest.newToken!);
      expect(raw).not.toContain(account.newToken!);
      expect(raw).toContain("scrypt$32768$8$1$");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
