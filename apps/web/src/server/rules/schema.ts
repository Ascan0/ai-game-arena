import { z } from "zod";

export const werewolfRuleConfigSchema = z.object({
  schemaVersion: z.literal(1),
  base: z.enum(["classic-werewolf-12", "werewolf-flex"]),
  playerCount: z.number().int().min(6).max(18),
  roles: z.object({
    wolf: z.number().int().min(0).max(12),
    villager: z.number().int().min(0).max(12),
    seer: z.number().int().min(0).max(12),
    witch: z.number().int().min(0).max(12),
    hunter: z.number().int().min(0).max(12),
    fool: z.number().int().min(0).max(12),
  }).strict(),
  rules: z.object({
    maxDays: z.number().int().min(1).max(30),
    witchSelfSave: z.enum(["first-night", "always", "never"]),
    wolfTieMeansNoKill: z.boolean(),
    exileTieMeansNoExile: z.boolean(),
    allowWolfSelfDestruct: z.boolean(),
    prompts: z.object({
      publicSummary: z.string().trim().min(1).max(500),
      agentObjective: z.string().trim().min(1).max(500),
      speaking: z.string().trim().min(1).max(500),
      voting: z.string().trim().min(1).max(500),
      wolf: z.string().trim().min(1).max(500),
      seer: z.string().trim().min(1).max(500),
      witch: z.string().trim().min(1).max(500),
    }).strict(),
  }).strict(),
}).strict();

const boundedText = z.string().trim().min(1).max(500);

export const genericRuleConfigSchema = z.object({
  schemaVersion: z.literal(2),
  base: z.literal("generic-strategy"),
  category: z.enum(["economic-market", "board-strategy", "negotiation", "auction-resource", "card-strategy", "custom"]),
  playerCount: z.number().int().min(2).max(32),
  engineStatus: z.enum(["ready", "design-only"]),
  blueprint: z.object({
    adapter: z.enum(["market-v1", "go-v1", "xiangqi-v1", "strategy-v1"]),
    turnMode: z.enum(["turn-based", "simultaneous", "round-based"]),
    setup: boundedText,
    turnStructure: z.array(boundedText).min(1).max(20),
    publicState: z.array(boundedText).min(1).max(20),
    privateState: z.array(boundedText).min(1).max(20),
    legalActions: z.array(boundedText).min(1).max(30),
    victoryConditions: z.array(boundedText).min(1).max(12),
    tieBreakers: z.array(boundedText).min(1).max(8),
    limits: z.object({
      maxRounds: z.number().int().min(1).max(500),
      maxActionsPerTurn: z.number().int().min(1).max(20),
      actionTimeoutSeconds: z.number().int().min(10).max(600),
    }).strict(),
  }).strict(),
  prompts: z.object({
    publicSummary: boundedText,
    agentObjective: boundedText,
    observationGuidance: boundedText,
    decisionGuidance: boundedText,
  }).strict(),
}).strict();

export const ruleConfigSchema = z.union([werewolfRuleConfigSchema, genericRuleConfigSchema]);

export const compileRulePromptSchema = z.object({
  description: z.string().trim().min(10).max(2_000),
  playerCount: z.number().int().min(2).max(32),
  category: z.enum(["social-deduction", "economic-market", "board-strategy", "negotiation", "auction-resource", "card-strategy", "custom"]).default("social-deduction"),
  currentConfig: ruleConfigSchema.optional(),
}).strict();

export const saveRuleDraftSchema = z.object({
  id: z.string().regex(/^RULE[A-F0-9]{10}$/).optional(),
  expectedVersion: z.number().int().min(1).optional(),
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(400).optional(),
  config: ruleConfigSchema,
}).strict();
