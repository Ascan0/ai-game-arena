import { z } from "zod";

export const ruleConfigSchema = z.object({
  schemaVersion: z.literal(1),
  base: z.literal("classic-werewolf-12"),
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
  }).strict(),
}).strict();

export const saveRuleDraftSchema = z.object({
  id: z.string().regex(/^RULE[A-F0-9]{10}$/).optional(),
  expectedVersion: z.number().int().min(1).optional(),
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(400).optional(),
  config: ruleConfigSchema,
}).strict();
