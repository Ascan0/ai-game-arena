import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { logOperationalError } from "./logger";

describe("structured operational logging", () => {
  afterEach(() => vi.restoreAllMocks());

  it("records bounded metadata without messages, stacks or secrets", () => {
    const output = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = Object.assign(new Error("DATABASE_URL=postgres://secret@host and sk-private"), { code: "ECONNREFUSED" });
    logOperationalError("worker.loop_error", error);
    expect(output).toHaveBeenCalledTimes(1);
    const serialized = String(output.mock.calls[0][0]);
    expect(serialized).toContain('"event":"worker.loop_error"');
    expect(serialized).toContain('"errorCode":"ECONNREFUSED"');
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("sk-private");
    expect(serialized).not.toContain("stack");
  });
});
