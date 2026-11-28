import { z } from "zod";
import { type LanguageModelUsage } from "ai";
import {
  assertAtBuildtime,
  getMessageFromError,
  tryCatch,
  getPrettyMoney,
} from "./utils.ts";
import { actions, getState } from "./state.ts";
import { print } from "./printing.ts";
import { type ModelPricing, type ModelUsage } from "./schemas.ts";
import { getDatabase } from "./db.ts";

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

  syncNewModelUsageForLimitWindow(model, defaultedUsage);
  actions.usage.appendToModelUsageForSession(defaultedUsage, model);
}

function readModelUsageInWindow() {
  const rows = getDatabase()
    .prepare(
      `SELECT model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, created_at
       FROM usage
       ORDER BY id`,
    )
    .all();

  const map: Record<string, ModelUsage[]> = {};
  for (const row of rows) {
    const modelUsage = map[String(row["model"])] ?? [];
    modelUsage.push({
      inputTokens: Number(row["input_tokens"]),
      outputTokens: Number(row["output_tokens"]),
      cacheReadTokens: Number(row["cache_read_tokens"]),
      cacheWriteTokens: Number(row["cache_write_tokens"]),
      date: Number(row["created_at"]),
    });
    map[String(row["model"])] = modelUsage;
  }
  return map;
}

export function isUsageLimitDisabled(model = getState().config.model) {
  const { usageLimit, pricingPerModel } = getState().config;
  const pricing = pricingPerModel[model];

  return pricing === undefined || usageLimit === undefined;
}

export function getExpiredTime() {
  const { usageLimit } = getState().config;
  assertAtBuildtime(usageLimit !== undefined);

  const now = Date.now();
  const msPerDuration = {
    s: 1_000,
    m: 1_000 * 60,
    h: 1_000 * 60 * 60,
    d: 1_000 * 60 * 60 * 24,
  };
  const durationSuffix = usageLimit.duration.slice(
    -1,
  ) as keyof typeof msPerDuration;
  const durationPrefix = Number(usageLimit.duration.slice(0, -1));
  const duration = durationPrefix * msPerDuration[durationSuffix];
  const expiredTime = now - duration;
  return expiredTime;
}

export function syncInitialModelUsageForLimitWindow() {
  if (isUsageLimitDisabled()) return;

  const expiredTime = getExpiredTime();

  const deleteResult = tryCatch(() => {
    getDatabase()
      .prepare("DELETE FROM usage WHERE created_at < ?")
      .run(expiredTime);
  });
  if (!deleteResult.ok) {
    print.error(
      `Failed to delete expired usage. Error: ${getMessageFromError(deleteResult.error)}`,
    );
    return;
  }

  actions.usage.setModelUsageForLimitWindow(readModelUsageInWindow());
}

export function syncNewModelUsageForLimitWindow(
  model: string,
  usage: ModelUsage,
) {
  if (isUsageLimitDisabled(model)) return;

  const insertResult = tryCatch(() => {
    getDatabase()
      .prepare(
        `INSERT INTO usage (model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        model,
        usage.inputTokens,
        usage.outputTokens,
        usage.cacheReadTokens,
        usage.cacheWriteTokens,
        usage.date,
      );
  });
  if (!insertResult.ok) {
    print.error(
      `Failed to write usage. Error: ${getMessageFromError(insertResult.error)}`,
    );
    return;
  }

  actions.usage.setModelUsageForLimitWindow(readModelUsageInWindow());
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

  const tokenUsageForLimitWindow = sumUsageTokens(
    getState().usage.modelUsageForLimitWindow[model] ?? [],
  );

  const costForSession = getUsageMoneyForModel(tokenUsageForSession, pricing);
  const { usageLimit } = getState().config;

  if (isUsageLimitDisabled()) {
    return `$${getPrettyMoney(costForSession)} in session`;
  }

  assertAtBuildtime(usageLimit !== undefined);
  const costForLimitWindow = getUsageMoneyForModel(
    tokenUsageForLimitWindow,
    pricing,
  );
  return `$${getPrettyMoney(costForSession)} in session, $${getPrettyMoney(costForLimitWindow)} of $${String(usageLimit.dollarAmount)} limit`;
}
