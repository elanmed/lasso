import { z } from "zod";
import { type LanguageModelUsage } from "ai";
import { getPrettyMoney } from "./utils.ts";
import { assertAtBuildtime } from "./asserts.ts";
import { actions, getState } from "./state.ts";
import { type ModelPricing, type ModelUsage } from "./schemas.ts";
import {
  deleteExpiredUsage,
  insertUsageEntry,
  listUsageEntries,
} from "./storage.ts";

export type { ModelUsage };

export const ModelUsageSchema = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  cacheReadTokens: z.number(),
  cacheWriteTokens: z.number(),
  date: z.number(),
});

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

const DOLLARS_PER_MILLION = 1_000_000;

export function getUsageMoneyForModel(
  usageTokens: TokenUsage,
  pricing: ModelPricing,
) {
  const inputPerMillion = pricing.inputPerMillion;
  const outputPerMillion = pricing.outputPerMillion;
  const cacheReadPerMillion = pricing.cacheReadPerMillion ?? inputPerMillion;
  const cacheWritePerMillion = pricing.cacheWritePerMillion ?? inputPerMillion;

  const uncachedInputTokens = Math.max(
    0,
    usageTokens.inputTokens -
      usageTokens.cacheReadTokens -
      usageTokens.cacheWriteTokens,
  );
  const inputCost =
    (uncachedInputTokens * inputPerMillion) / DOLLARS_PER_MILLION;
  const outputCost =
    (usageTokens.outputTokens * outputPerMillion) / DOLLARS_PER_MILLION;
  const cacheReadCost =
    (usageTokens.cacheReadTokens * cacheReadPerMillion) / DOLLARS_PER_MILLION;
  const cacheWriteCost =
    (usageTokens.cacheWriteTokens * cacheWritePerMillion) / DOLLARS_PER_MILLION;

  return inputCost + outputCost + cacheReadCost + cacheWriteCost;
}

export function sumUsageTokens(modelUsage: ModelUsage[]): TokenUsage {
  return modelUsage.reduce<TokenUsage>(
    (accum, curr) => ({
      inputTokens: accum.inputTokens + curr.inputTokens,
      outputTokens: accum.outputTokens + curr.outputTokens,
      cacheReadTokens: accum.cacheReadTokens + curr.cacheReadTokens,
      cacheWriteTokens: accum.cacheWriteTokens + curr.cacheWriteTokens,
    }),
    {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
  );
}

export function appendModelUsage(
  usage: LanguageModelUsage,
  model = getState().config.model,
) {
  const now = Date.now();

  const defaultedUsage: ModelUsage = {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    cacheReadTokens: usage.inputTokenDetails.cacheReadTokens ?? 0,
    cacheWriteTokens: usage.inputTokenDetails.cacheWriteTokens ?? 0,
    date: now,
  };

  syncNewModelUsageForSpendWindow(model, defaultedUsage);
  actions.usage.appendToModelUsageForSession(defaultedUsage, model);
}

function readModelUsageInWindow() {
  const entries = listUsageEntries();
  if (entries === null) return null;

  const map: Record<string, ModelUsage[]> = {};
  for (const entry of entries) {
    const modelUsage = map[entry.model] ?? [];
    modelUsage.push({
      inputTokens: entry.inputTokens,
      outputTokens: entry.outputTokens,
      cacheReadTokens: entry.cacheReadTokens,
      cacheWriteTokens: entry.cacheWriteTokens,
      date: entry.createdAt,
    });
    map[entry.model] = modelUsage;
  }
  return map;
}

export function isSpendTrackingDisabled(model = getState().config.model) {
  const { spendTracking, pricingPerModel } = getState().config;
  const pricing = pricingPerModel[model];

  return pricing === undefined || spendTracking === undefined;
}

export function getSpendWindowStart() {
  const { spendTracking } = getState().config;
  assertAtBuildtime(spendTracking !== undefined);

  const now = Date.now();
  const msPerWindow = {
    s: 1_000,
    m: 1_000 * 60,
    h: 1_000 * 60 * 60,
    d: 1_000 * 60 * 60 * 24,
  };
  const windowSuffix = spendTracking.window.slice(
    -1,
  ) as keyof typeof msPerWindow;
  const windowPrefix = Number(spendTracking.window.slice(0, -1));
  const windowMs = windowPrefix * msPerWindow[windowSuffix];
  return now - windowMs;
}

export function getSpendWindowCost(pricing: ModelPricing) {
  const { model } = getState().config;
  const tokenUsage = sumUsageTokens(
    getState().usage.modelUsageForSpendWindow[model] ?? [],
  );
  return getUsageMoneyForModel(tokenUsage, pricing);
}

export function syncInitialModelUsageForSpendWindow() {
  if (isSpendTrackingDisabled()) return;

  if (!deleteExpiredUsage(getSpendWindowStart())) return;

  const modelUsage = readModelUsageInWindow();
  if (modelUsage === null) return;

  actions.usage.setModelUsageForSpendWindow(modelUsage);
}

export function syncNewModelUsageForSpendWindow(
  model: string,
  usage: ModelUsage,
) {
  if (isSpendTrackingDisabled(model)) return;

  const inserted = insertUsageEntry({
    model,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    createdAt: usage.date,
  });
  if (!inserted) return;

  const modelUsage = readModelUsageInWindow();
  if (modelUsage === null) return;

  actions.usage.setModelUsageForSpendWindow(modelUsage);
}

export function getPrettyTokenUsage() {
  const { model } = getState().config;
  const pricing = getState().config.pricingPerModel[model];
  const tokenUsageForSession = sumUsageTokens(
    getState().usage.modelUsageForSession[model] ?? [],
  );

  if (pricing === undefined) {
    return `${(tokenUsageForSession.inputTokens + tokenUsageForSession.outputTokens).toLocaleString()} tokens in session`;
  }

  const costForSession = getUsageMoneyForModel(tokenUsageForSession, pricing);
  const { spendTracking } = getState().config;

  if (isSpendTrackingDisabled()) {
    return `$${getPrettyMoney(costForSession)} in session`;
  }

  assertAtBuildtime(spendTracking !== undefined);
  const costForSpendWindow = getSpendWindowCost(pricing);

  if (spendTracking.dollarLimit === undefined) {
    return `$${getPrettyMoney(costForSession)} in session, $${getPrettyMoney(costForSpendWindow)} in ${spendTracking.window}`;
  }

  return `$${getPrettyMoney(costForSession)} in session, $${getPrettyMoney(costForSpendWindow)} of $${String(spendTracking.dollarLimit)} limit`;
}
