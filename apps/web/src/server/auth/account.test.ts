import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  hashPassword,
  listAccountSessions,
  loginAccount,
  registerAccount,
  revokeOtherAccountSessions,
  verifyPassword,
} from "./account";
import { createFileAuthRepository, createMemoryAuthRepository, setAuthRepositoryForTests } from "./repository";
import { deleteCurrentSession, ensureGuestSession, getOptionalSession } from "./session";

function request(cookie?: string, userAgent = "Mozilla/5.0 Chrome/126.0 Macintosh") {
  return new Request("http://localhost/api/auth/register", {
    method: "POST",
    headers: {
      ...(cookie ? { cookie } : {}),
      "user-agent": userAgent,
    },
  });
}

describe("account credentials and session rotation", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("SESSION_COOKIE_SECURE", "false");
    setAuthRepositoryForTests(createMemoryAuthRepository());
  });

  afterEach(() => vi.unstubAllEnvs());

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
    const account = await registerAccount(request(), guest, {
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
    const account = await registerAccount(request(), guest, {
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

  it("keeps a guest identity recoverable when signing into an existing account", async () => {
    const email = `restore-${crypto.randomUUID()}@example.com`;
    const ownerGuest = await ensureGuestSession(request());
    await registerAccount(request(), ownerGuest, {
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
      const account = await registerAccount(request(), guest, {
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
