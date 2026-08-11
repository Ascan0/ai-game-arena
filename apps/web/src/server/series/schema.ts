import { z } from "zod";

const providerSchema = z.enum(["openai", "anthropic", "gemini", "deepseek", "qwen", "moonshot", "zhipu", "compatible"]);

export const seriesIdSchema = z.string().regex(/^SER[A-F0-9]{12}$/);

export const createSeriesSchema = z.object({
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(400).optional(),
  isPublic: z.boolean().default(false),
  format: z.enum(["faction-3", "roles-12"]),
  rulePackage: z.object({
    id: z.string().regex(/^RULE[A-F0-9]{10}$/),
    version: z.number().int().min(1),
  }).strict().optional(),
  maxModelTurns: z.number().int().min(10).max(2_000),
  maxModelTokens: z.number().int().min(10_000).max(50_000_000),
  entrants: z.array(z.object({
    name: z.string().trim().min(1).max(40),
    provider: providerSchema,
    model: z.string().trim().min(1).max(120),
    temperature: z.number().min(0).max(2),
    baseUrl: z.string().trim().max(500).optional(),
    strategy: z.string().trim().max(500).optional(),
    apiKey: z.string().trim().min(8).max(1_000),
  }).strict()).length(12),
}).strict();

export const seriesMutationSchema = z.object({ expectedRevision: z.number().int().min(0) }).strict();
