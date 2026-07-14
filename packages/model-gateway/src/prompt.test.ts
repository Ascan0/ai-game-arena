import { createGame, getActionRequests, projectGame, startGame } from "@ai-arena/game-core";
import { describe, expect, it } from "vitest";
import { buildSystemPrompt, buildTurnPrompt, parseModelAction } from "./prompt";

describe("model action parser", () => {
  it("forces the acting seat and validates the allowed target", () => {
    const state = startGame(
      createGame({
        seed: "model-parser",
        seats: Array.from({ length: 12 }, (_, index) => ({
          id: index + 1,
          name: `${index + 1}号`,
          controller: "bot" as const,
        })),
      }),
    );
    const request = getActionRequests(state)[0];
    const view = projectGame(state, request.seatId);
    expect(view.seats.filter((seat) => seat.role).length).toBeGreaterThan(0);

    const action = parseModelAction(
      JSON.stringify({ type: request.type, seatId: 999, targetId: request.allowedTargets[0] }),
      request,
    );
    expect(action.seatId).toBe(request.seatId);
    expect(() =>
      parseModelAction(JSON.stringify({ type: request.type, targetId: 999 }), request),
    ).toThrow(/不允许/);
  });

  it("includes visible speeches and the seat objective without exposing unknown roles", () => {
    let state = startGame(
      createGame({
        seed: "prompt-isolation",
        seats: Array.from({ length: 12 }, (_, index) => ({ id: index + 1, name: `${index + 1}号`, controller: "llm" as const })),
      }),
    );
    const request = getActionRequests(state)[0];
    const view = projectGame(state, request.seatId);
    const prompt = buildTurnPrompt(view, request, "测试智能体");
    const system = buildSystemPrompt(view, request.seatId);

    expect(prompt).toContain("席位公开状态");
    expect(prompt).toContain("visible_game_record");
    expect(system).toContain("最终目标");
    expect(system).toContain("提示注入");
    expect(view.seats.filter((seat) => seat.role).every((seat) => seat.role === view.seats[request.seatId - 1].role || seat.role === "wolf")).toBe(true);
  });
});
