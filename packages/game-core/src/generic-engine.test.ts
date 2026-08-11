import { describe, expect, it } from "vitest";
import { advanceRuleBots } from "./bot";
import { applyAction, getActionRequests, startGame } from "./engine";
import { createGenericGame, projectGenericGame } from "./generic-engine";
import { genericRulePackConfig, inspectGenericRulePack } from "./rules";

const seats = (count: number) => Array.from({ length: count }, (_, index) => ({ id: index + 1, name: `${index + 1}号`, controller: "bot" as const }));

describe("deterministic generic referees", () => {
  it("keeps a seat active up to the configured action limit and supports ending early", () => {
    const config = genericRulePackConfig("negotiation", 2);
    config.blueprint.limits.maxActionsPerTurn = 2;
    const started = startGame(createGenericGame({ seed: "multi-action", seats: seats(2), config }));
    const first = applyAction(started, { type: "generic_action", seatId: 1, actionId: "choice-1" });

    expect(first.generic?.turnSeatId).toBe(1);
    expect(getActionRequests(first)[0].allowedActions).toContainEqual(expect.objectContaining({ id: "end-turn" }));
    const endedEarly = applyAction(first, { type: "generic_action", seatId: 1, actionId: "end-turn" });
    expect(endedEarly.generic?.turnSeatId).toBe(2);
    expect(endedEarly.generic?.turnSerial).toBe(2);
  });

  it("collects simultaneous actions privately and resolves them in seat order", () => {
    const config = genericRulePackConfig("negotiation", 3);
    config.blueprint.turnMode = "simultaneous";
    config.blueprint.limits.maxActionsPerTurn = 1;
    const started = startGame(createGenericGame({ seed: "simultaneous", seats: seats(3), config }));

    const afterSeatThree = applyAction(started, { type: "generic_action", seatId: 3, actionId: "choice-1" });
    expect(afterSeatThree.events).toHaveLength(started.events.length);
    expect(getActionRequests(afterSeatThree).map((request) => request.seatId)).toEqual([1, 2]);
    const afterSeatOne = applyAction(afterSeatThree, { type: "generic_action", seatId: 1, actionId: "choice-1" });
    const resolved = applyAction(afterSeatOne, { type: "generic_action", seatId: 2, actionId: "choice-1" });

    expect(resolved.generic?.round).toBe(2);
    expect(resolved.events.slice(-3).map((event) => event.seatId)).toEqual([1, 2, 3]);
    expect(getActionRequests(resolved).map((request) => request.seatId)).toEqual([1, 2, 3]);
  });

  it("advances every configured stage in round-based mode", () => {
    const config = genericRulePackConfig("negotiation", 2);
    config.blueprint.turnMode = "round-based";
    config.blueprint.turnStructure = ["谈判", "结算"];
    const started = startGame(createGenericGame({ seed: "stages", seats: seats(2), config }));
    const one = applyAction(started, { type: "generic_action", seatId: 1, actionId: "choice-1" });
    const two = applyAction(one, { type: "generic_action", seatId: 2, actionId: "choice-1" });

    expect(two.generic).toMatchObject({ round: 1, stageIndex: 1, turnSeatId: 1 });
    expect(projectGenericGame(two, 1).generic).toMatchObject({ stage: "结算", stageCount: 2 });
    const three = applyAction(two, { type: "generic_action", seatId: 1, actionId: "choice-1" });
    const four = applyAction(three, { type: "generic_action", seatId: 2, actionId: "choice-1" });
    expect(four.generic).toMatchObject({ round: 2, stageIndex: 0, turnSeatId: 1 });
  });

  it("records timeout as a deterministic system action", () => {
    const config = genericRulePackConfig("negotiation", 2);
    const started = startGame(createGenericGame({ seed: "timeout", seats: seats(2), config }));
    const timedOut = applyAction(started, { type: "generic_timeout", seatId: 1 });

    expect(timedOut.generic?.turnSeatId).toBe(2);
    expect(timedOut.events.at(-1)?.message).toContain("超时");
    expect(timedOut.generic?.actionsTaken).toBe(0);
  });

  it("executes a market match and keeps portfolio state private", () => {
    const config = genericRulePackConfig("economic-market", 2);
    config.blueprint.limits.maxRounds = 2;
    const started = startGame(createGenericGame({ seed: "market", seats: seats(2), config }));
    const request = getActionRequests(started)[0];
    const next = applyAction(started, { type: "generic_action", seatId: request.seatId, actionId: "buy-1" });

    expect(projectGenericGame(next, 1).generic?.privateState).toMatchObject({ cash: 900, inventory: 1 });
    expect(projectGenericGame(next, 2).generic?.privateState).toMatchObject({ cash: 1000, inventory: 0 });
    expect(projectGenericGame(next, null).generic?.privateState).toEqual({});
    const finished = advanceRuleBots(next, 20);
    expect(finished.status).toBe("ended");
    expect(finished.generic?.round).toBe(2);
    expect(finished.day).toBe(2);
    expect(getActionRequests(finished)).toEqual([]);
    expect(finished.events.at(-1)).toMatchObject({ day: 2, phase: "ended", type: "result" });
  });

  it.each(["go-v1", "xiangqi-v1"] as const)("offers only referee-generated legal actions for %s", (adapter) => {
    const config = genericRulePackConfig("board-strategy", 2);
    config.blueprint.adapter = adapter;
    config.blueprint.limits.maxRounds = 2;
    const started = startGame(createGenericGame({ seed: adapter, seats: seats(2), config }));
    const request = getActionRequests(started)[0];

    expect(request.type).toBe("generic_action");
    expect(request.allowedActions?.length).toBeGreaterThan(0);
    const finished = advanceRuleBots(started, 30);
    expect(finished.status).toBe("ended");
    expect(finished.winner).toBeTruthy();
  });

  it("simulates the safe strategy adapter without executing generated code", () => {
    const config = genericRulePackConfig("negotiation", 4);
    config.blueprint.legalActions = ["公开提案", "接受联盟", "保留资源"];
    config.blueprint.limits.maxRounds = 3;
    const inspection = inspectGenericRulePack(config);

    expect(inspection.validation.valid).toBe(true);
    expect(inspection.simulation).toMatchObject({ executable: true, completed: 4, failed: 0 });
  });
});
