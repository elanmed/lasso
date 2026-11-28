import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import { DatabaseSync } from "node:sqlite";
import type { LanguageModelUsage } from "ai";
import {
  ModelUsageSchema,
  getUsageMoneyForModel,
  sumUsageTokens,
  appendModelUsage,
  getExpiredTime,
  isUsageLimitDisabled,
  syncInitialModelUsageForLimitWindow,
  getPrettyTokenUsage,
} from "./usage.ts";
import { actions, getState } from "./state.ts";
import { setupTestContext, setupFakeDatabase } from "./test-helpers.ts";
import { dbDeps } from "./deps.ts";
import { closeDatabase } from "./db.ts";

describe("ModelUsageSchema", () => {
  it("parses model usage", () => {
    assert.deepStrictEqual(
      ModelUsageSchema.parse({
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 2,
        cacheWriteTokens: 1,
        date: 123,
      }),
      {
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 2,
        cacheWriteTokens: 1,
        date: 123,
      },
    );
  });

  it("rejects model usage without a date", () => {
    const result = ModelUsageSchema.safeParse({
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 2,
      cacheWriteTokens: 1,
    });
    assert.strictEqual(result.success, false);
  });
});

describe("getUsageMoneyForModel", () => {
  it("computes cost across input, output, and cache tokens", () => {
    const result = getUsageMoneyForModel(
      {
        inputTokens: 900_000,
        outputTokens: 200_000,
        cacheReadTokens: 300_000,
        cacheWriteTokens: 100_000,
      },
      {
        inputPerMillion: 1,
        outputPerMillion: 5,
        cacheReadPerMillion: 0.25,
        cacheWritePerMillion: 1.25,
      },
    );
    assert.strictEqual(result, 1.7);
  });

  it("clamps uncached input tokens to zero when cache tokens exceed input tokens", () => {
    const result = getUsageMoneyForModel(
      {
        inputTokens: 100_000,
        outputTokens: 0,
        cacheReadTokens: 300_000,
        cacheWriteTokens: 100_000,
      },
      {
        inputPerMillion: 1,
        outputPerMillion: 5,
        cacheReadPerMillion: 0.25,
        cacheWritePerMillion: 1.25,
      },
    );
    assert.strictEqual(result, 0.2);
  });

  it("uses the input price when cache prices are omitted", () => {
    const result = getUsageMoneyForModel(
      {
        inputTokens: 2_000_000,
        outputTokens: 0,
        cacheReadTokens: 1_000_000,
        cacheWriteTokens: 500_000,
      },
      { inputPerMillion: 2, outputPerMillion: 10 },
    );
    assert.strictEqual(result, 4);
  });
});

describe("sumUsageTokens", () => {
  it("returns all zeros for an empty array", () => {
    assert.deepStrictEqual(sumUsageTokens([]), {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });

  it("sums each token type across entries", () => {
    assert.deepStrictEqual(
      sumUsageTokens([
        {
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 10,
          cacheWriteTokens: 5,
          date: 1_000,
        },
        {
          inputTokens: 150,
          outputTokens: 80,
          cacheReadTokens: 20,
          cacheWriteTokens: 10,
          date: 2_000,
        },
      ]),
      {
        inputTokens: 250,
        outputTokens: 130,
        cacheReadTokens: 30,
        cacheWriteTokens: 15,
      },
    );
  });
});

describe("usage", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  describe("appendModelUsage", () => {
    beforeEach(() => {
      setupTestContext();
      actions.config.setModel("gpt-4");
      actions.config.setPricingPerModel({
        "gpt-4": {
          inputPerMillion: 1,
          outputPerMillion: 5,
          cacheReadPerMillion: 0.25,
          cacheWritePerMillion: 1.25,
        },
        claude: {
          inputPerMillion: 1,
          outputPerMillion: 5,
          cacheReadPerMillion: 0.25,
          cacheWritePerMillion: 1.25,
        },
      });
      actions.config.setUsageLimit({ duration: "60m", dollarAmount: 10 });
    });

    it("appends the full usage on the first call", () => {
      mock.method(Date, "now", () => 1_000);

      appendModelUsage({
        inputTokens: 100,
        outputTokens: 50,
        inputTokenDetails: {
          cacheReadTokens: 10,
          cacheWriteTokens: 5,
        },
      } as LanguageModelUsage);

      const expectedUsage = {
        "gpt-4": [
          {
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 10,
            cacheWriteTokens: 5,
            date: 1_000,
          },
        ],
      };
      assert.deepStrictEqual(
        getState().usage.modelUsageForLimitWindow,
        expectedUsage,
      );
      assert.deepStrictEqual(
        getState().usage.modelUsageForSession,
        expectedUsage,
      );
    });

    it("appends the full usage on subsequent calls", () => {
      let now = 1_000;
      mock.method(Date, "now", () => now);

      appendModelUsage({
        inputTokens: 100,
        outputTokens: 50,
        inputTokenDetails: {
          cacheReadTokens: 10,
          cacheWriteTokens: 5,
        },
      } as LanguageModelUsage);

      now = 2_000;
      appendModelUsage({
        inputTokens: 150,
        outputTokens: 80,
        inputTokenDetails: {
          cacheReadTokens: 20,
          cacheWriteTokens: 10,
        },
      } as LanguageModelUsage);

      const expectedUsage = {
        "gpt-4": [
          {
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 10,
            cacheWriteTokens: 5,
            date: 1_000,
          },
          {
            inputTokens: 150,
            outputTokens: 80,
            cacheReadTokens: 20,
            cacheWriteTokens: 10,
            date: 2_000,
          },
        ],
      };
      assert.deepStrictEqual(
        getState().usage.modelUsageForLimitWindow,
        expectedUsage,
      );
      assert.deepStrictEqual(
        getState().usage.modelUsageForSession,
        expectedUsage,
      );
    });

    it("tracks different models separately", () => {
      let now = 1_000;
      mock.method(Date, "now", () => now);

      appendModelUsage({
        inputTokens: 100,
        outputTokens: 50,
        inputTokenDetails: {
          cacheReadTokens: 10,
          cacheWriteTokens: 5,
        },
      } as LanguageModelUsage);

      now = 2_000;
      actions.config.setModel("claude");
      appendModelUsage({
        inputTokens: 30,
        outputTokens: 15,
        inputTokenDetails: {
          cacheReadTokens: 3,
          cacheWriteTokens: 1,
        },
      } as LanguageModelUsage);

      const expectedUsage = {
        "gpt-4": [
          {
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 10,
            cacheWriteTokens: 5,
            date: 1_000,
          },
        ],
        claude: [
          {
            inputTokens: 30,
            outputTokens: 15,
            cacheReadTokens: 3,
            cacheWriteTokens: 1,
            date: 2_000,
          },
        ],
      };
      assert.deepStrictEqual(
        getState().usage.modelUsageForLimitWindow,
        expectedUsage,
      );
      assert.deepStrictEqual(
        getState().usage.modelUsageForSession,
        expectedUsage,
      );
    });

    it("skips the limit window for a model argument without pricing", () => {
      mock.method(Date, "now", () => 1_000);

      appendModelUsage(
        {
          inputTokens: 30,
          outputTokens: 15,
          inputTokenDetails: {
            cacheReadTokens: 3,
            cacheWriteTokens: 1,
          },
        } as LanguageModelUsage,
        "unpriced",
      );

      assert.deepStrictEqual(getState().usage.modelUsageForLimitWindow, {});
      assert.deepStrictEqual(getState().usage.modelUsageForSession, {
        unpriced: [
          {
            inputTokens: 30,
            outputTokens: 15,
            cacheReadTokens: 3,
            cacheWriteTokens: 1,
            date: 1_000,
          },
        ],
      });
    });

    it("records session usage under the model argument when it differs from the configured model", () => {
      mock.method(Date, "now", () => 1_000);

      appendModelUsage(
        {
          inputTokens: 30,
          outputTokens: 15,
          inputTokenDetails: {
            cacheReadTokens: 3,
            cacheWriteTokens: 1,
          },
        } as LanguageModelUsage,
        "claude",
      );

      const expectedUsage = {
        claude: [
          {
            inputTokens: 30,
            outputTokens: 15,
            cacheReadTokens: 3,
            cacheWriteTokens: 1,
            date: 1_000,
          },
        ],
      };
      assert.deepStrictEqual(
        getState().usage.modelUsageForSession,
        expectedUsage,
      );
      assert.deepStrictEqual(
        getState().usage.modelUsageForLimitWindow,
        expectedUsage,
      );
    });

    it("defaults missing token detail values to 0", () => {
      mock.method(Date, "now", () => 1_000);

      appendModelUsage({
        inputTokens: 100,
        outputTokens: 50,
        inputTokenDetails: {
          cacheReadTokens: undefined,
          cacheWriteTokens: undefined,
        },
      } as LanguageModelUsage);

      const expectedUsage = {
        "gpt-4": [
          {
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            date: 1_000,
          },
        ],
      };
      assert.deepStrictEqual(
        getState().usage.modelUsageForLimitWindow,
        expectedUsage,
      );
      assert.deepStrictEqual(
        getState().usage.modelUsageForSession,
        expectedUsage,
      );
    });

    it("appends to session usage only when the usage limit is disabled", () => {
      mock.method(Date, "now", () => 1_000);
      actions.config.setPricingPerModel({});
      actions.config.setUsageLimit(undefined);

      appendModelUsage({
        inputTokens: 100,
        outputTokens: 50,
        inputTokenDetails: {
          cacheReadTokens: 10,
          cacheWriteTokens: 5,
        },
      } as LanguageModelUsage);

      assert.deepStrictEqual(getState().usage.modelUsageForSession, {
        "gpt-4": [
          {
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 10,
            cacheWriteTokens: 5,
            date: 1_000,
          },
        ],
      });
      assert.deepStrictEqual(getState().usage.modelUsageForLimitWindow, {});
    });
  });

  describe("isUsageLimitDisabled", () => {
    beforeEach(() => {
      setupTestContext();
    });

    it("returns true when the model has no pricing configured", () => {
      actions.config.setModel("unknown-model");
      assert.strictEqual(isUsageLimitDisabled(), true);
    });

    it("returns true when the usage limit is undefined", () => {
      actions.config.setModel("gpt-4");
      actions.config.setPricingPerModel({
        "gpt-4": {
          inputPerMillion: 1,
          outputPerMillion: 5,
        },
      });
      assert.strictEqual(isUsageLimitDisabled(), true);
    });

    it("returns false when pricing and usage limit are configured", () => {
      actions.config.setModel("gpt-4");
      actions.config.setPricingPerModel({
        "gpt-4": {
          inputPerMillion: 1,
          outputPerMillion: 5,
        },
      });
      actions.config.setUsageLimit({ duration: "60m", dollarAmount: 10 });
      assert.strictEqual(isUsageLimitDisabled(), false);
    });

    it("checks the model argument instead of the configured model", () => {
      actions.config.setModel("gpt-4");
      actions.config.setPricingPerModel({
        claude: {
          inputPerMillion: 1,
          outputPerMillion: 5,
        },
      });
      actions.config.setUsageLimit({ duration: "60m", dollarAmount: 10 });
      assert.strictEqual(isUsageLimitDisabled("claude"), false);
      assert.strictEqual(isUsageLimitDisabled("gpt-4"), true);
    });
  });

  describe("getExpiredTime", () => {
    beforeEach(() => {
      setupTestContext();
      mock.method(Date, "now", () => 1_000_000);
    });

    it("throws when the usage limit is undefined", () => {
      actions.config.setUsageLimit(undefined);
      assert.throws(() => getExpiredTime());
    });

    it("computes the expired time for seconds", () => {
      actions.config.setUsageLimit({ duration: "100s", dollarAmount: 10 });
      assert.strictEqual(getExpiredTime(), 1_000_000 - 100_000);
    });

    it("computes the expired time for minutes", () => {
      actions.config.setUsageLimit({ duration: "10m", dollarAmount: 10 });
      assert.strictEqual(getExpiredTime(), 1_000_000 - 600_000);
    });

    it("computes the expired time for hours", () => {
      actions.config.setUsageLimit({ duration: "2h", dollarAmount: 10 });
      assert.strictEqual(getExpiredTime(), 1_000_000 - 7_200_000);
    });

    it("computes the expired time for days", () => {
      actions.config.setUsageLimit({ duration: "3d", dollarAmount: 10 });
      assert.strictEqual(getExpiredTime(), 1_000_000 - 259_200_000);
    });
  });
});

describe("usage-format", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  describe("getPrettyTokenUsage", () => {
    beforeEach(() => {
      setupTestContext();
      actions.config.setPricingPerModel({
        "claude-haiku-4-5": {
          inputPerMillion: 1,
          outputPerMillion: 5,
          cacheReadPerMillion: 0.25,
          cacheWritePerMillion: 1.25,
        },
        "claude-sonnet-4-6": {
          inputPerMillion: 3,
          outputPerMillion: 15,
          cacheReadPerMillion: 0.75,
          cacheWritePerMillion: 3.75,
        },
        "claude-opus-4-6": {
          inputPerMillion: 5,
          outputPerMillion: 25,
          cacheReadPerMillion: 1.25,
          cacheWritePerMillion: 6.25,
        },
      });
      actions.config.setUsageLimit({ duration: "60m", dollarAmount: 10 });
    });

    describe("calculates costs", () => {
      it("known model with no modelUsage returns $0.0000", () => {
        actions.config.setModel("claude-haiku-4-5");
        const result = getPrettyTokenUsage();
        assert.equal(result, "$0.000 in session, $0.000 of $10 limit");
      });

      it("calculates prompt token costs correctly", () => {
        // haiku: input=$1/M, 2_000_000 prompt = $2.0000
        actions.config.setModel("claude-haiku-4-5");

        appendModelUsage({
          inputTokens: 2_000_000,
          outputTokens: 0,
          inputTokenDetails: {
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
        } as LanguageModelUsage);
        const result = getPrettyTokenUsage();
        assert.equal(result, "$2.000 in session, $2.000 of $10 limit");
      });

      it("calculates completion token costs correctly", () => {
        // haiku: output=$5/M, 600_000 completion = $3.0000
        actions.config.setModel("claude-haiku-4-5");
        appendModelUsage({
          inputTokens: 0,
          outputTokens: 600_000,
          inputTokenDetails: {
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
        } as LanguageModelUsage);
        const result = getPrettyTokenUsage();
        assert.equal(result, "$3.000 in session, $3.000 of $10 limit");
      });

      it("calculates cache read token costs correctly", () => {
        // haiku: cacheRead=$0.25/M
        // 1_000_000 input tokens, all cache reads = $0.25
        actions.config.setModel("claude-haiku-4-5");
        appendModelUsage({
          inputTokens: 1_000_000,
          outputTokens: 0,
          inputTokenDetails: {
            cacheReadTokens: 1_000_000,
            cacheWriteTokens: 0,
          },
        } as LanguageModelUsage);
        const result = getPrettyTokenUsage();
        assert.equal(result, "$0.250 in session, $0.250 of $10 limit");
      });

      it("calculates cache write token costs correctly", () => {
        // haiku: cacheWrite=$1.25/M
        // 1_000_000 input tokens, all cache writes = $1.25
        actions.config.setModel("claude-haiku-4-5");
        appendModelUsage({
          inputTokens: 1_000_000,
          outputTokens: 0,
          inputTokenDetails: {
            cacheReadTokens: 0,
            cacheWriteTokens: 1_000_000,
          },
        } as LanguageModelUsage);
        const result = getPrettyTokenUsage();
        assert.equal(result, "$1.250 in session, $1.250 of $10 limit");
      });

      it("calculates combined input, output, and cache costs correctly", () => {
        // haiku: input=$1/M, output=$5/M, cacheRead=$0.25/M, cacheWrite=$1.25/M
        // 900_000 input (500_000 uncached + 300_000 cacheRead + 100_000 cacheWrite) + 200_000 output
        // = $0.50 + $1.00 + $0.075 + $0.125 = $1.70
        actions.config.setModel("claude-haiku-4-5");
        appendModelUsage({
          inputTokens: 900_000,
          outputTokens: 200_000,
          inputTokenDetails: {
            cacheReadTokens: 300_000,
            cacheWriteTokens: 100_000,
          },
        } as LanguageModelUsage);
        const result = getPrettyTokenUsage();
        assert.equal(result, "$1.700 in session, $1.700 of $10 limit");
      });
    });

    describe("usage limits", () => {
      it("shows cost against the dollar limit when configured", () => {
        actions.config.setModel("claude-haiku-4-5");
        actions.config.setUsageLimit({ duration: "60m", dollarAmount: 10 });
        appendModelUsage({
          inputTokens: 900_000,
          outputTokens: 200_000,
          inputTokenDetails: {
            cacheReadTokens: 300_000,
            cacheWriteTokens: 100_000,
          },
        } as LanguageModelUsage);
        const result = getPrettyTokenUsage();
        assert.equal(result, "$1.700 in session, $1.700 of $10 limit");
      });

      it("shows session and limit window costs separately when they differ", () => {
        actions.config.setModel("claude-haiku-4-5");
        appendModelUsage({
          inputTokens: 900_000,
          outputTokens: 200_000,
          inputTokenDetails: {
            cacheReadTokens: 300_000,
            cacheWriteTokens: 100_000,
          },
        } as LanguageModelUsage);
        actions.usage.setModelUsageForLimitWindow({
          "claude-haiku-4-5": [
            {
              inputTokens: 100_000,
              outputTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              date: 1_000,
            },
          ],
        });
        const result = getPrettyTokenUsage();
        assert.equal(result, "$1.700 in session, $0.100 of $10 limit");
      });

      it("shows only session cost when the usage limit is disabled", () => {
        actions.config.setModel("claude-haiku-4-5");
        actions.config.setUsageLimit(undefined);
        appendModelUsage({
          inputTokens: 900_000,
          outputTokens: 200_000,
          inputTokenDetails: {
            cacheReadTokens: 300_000,
            cacheWriteTokens: 100_000,
          },
        } as LanguageModelUsage);
        const result = getPrettyTokenUsage();
        assert.equal(result, "$1.700 in session");
      });
    });

    describe("totals and formatting", () => {
      it("accumulates all token types across multiple modelUsage", () => {
        // haiku: input=$1/M, output=$5/M, cacheRead=$0.25/M, cacheWrite=$1.25/M
        // usage1: 800_000 input (200_000 uncached + 400_000 cacheRead + 200_000 cacheWrite) + 100_000 output
        //   = $0.20 + $0.50 + $0.10 + $0.25 = $1.05
        // usage2: 1_600_000 input (500_000 uncached + 500_000 cacheRead + 600_000 cacheWrite) + 200_000 output
        //   = $0.50 + $1.00 + $0.125 + $0.75 = $2.375
        // total = $3.425
        actions.config.setModel("claude-haiku-4-5");
        appendModelUsage({
          inputTokens: 800_000,
          outputTokens: 100_000,
          inputTokenDetails: {
            cacheReadTokens: 400_000,
            cacheWriteTokens: 200_000,
          },
        } as LanguageModelUsage);
        appendModelUsage({
          inputTokens: 1_600_000,
          outputTokens: 200_000,
          inputTokenDetails: {
            cacheReadTokens: 500_000,
            cacheWriteTokens: 600_000,
          },
        } as LanguageModelUsage);
        const result = getPrettyTokenUsage();
        assert.equal(result, "$3.425 in session, $3.425 of $10 limit");
      });

      it("falls back to the input price when cache pricing is omitted", () => {
        actions.config.setPricingPerModel({
          "test-model": {
            inputPerMillion: 2,
            outputPerMillion: 10,
          },
        });
        actions.config.setModel("test-model");
        appendModelUsage({
          inputTokens: 2_000_000,
          outputTokens: 0,
          inputTokenDetails: {
            cacheReadTokens: 1_000_000,
            cacheWriteTokens: 500_000,
          },
        } as LanguageModelUsage);
        const result = getPrettyTokenUsage();
        assert.equal(result, "$4.000 in session, $4.000 of $10 limit");
      });

      it("formats cost with commas for large totals", () => {
        // opus: input=$5/M
        // 200_000_000 input tokens = (200_000_000 * 5) / 1_000_000 = $1,000.0000
        actions.config.setModel("claude-opus-4-6");
        appendModelUsage({
          inputTokens: 200_000_000,
          outputTokens: 0,
          inputTokenDetails: {
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
        } as LanguageModelUsage);
        const result = getPrettyTokenUsage();
        assert.equal(result, "$1,000.000 in session, $1,000.000 of $10 limit");
      });

      it("formats cost with commas for very large totals across multiple modelUsage", () => {
        // opus: input=$5/M, output=$25/M
        // usage1: 300_000_000 input + 40_000_000 output = $1,500 + $1,000 = $2,500
        // usage2: 400_000_000 input + 120_000_000 output = $2,000 + $3,000 = $5,000
        // total = $7,500.000
        actions.config.setModel("claude-opus-4-6");
        appendModelUsage({
          inputTokens: 300_000_000,
          outputTokens: 40_000_000,
          inputTokenDetails: {
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
        } as LanguageModelUsage);
        appendModelUsage({
          inputTokens: 400_000_000,
          outputTokens: 120_000_000,
          inputTokenDetails: {
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
        } as LanguageModelUsage);
        const result = getPrettyTokenUsage();
        assert.equal(result, "$7,500.000 in session, $7,500.000 of $10 limit");
      });
    });
  });

  describe("getPrettyTokenUsage no pricing configured", () => {
    beforeEach(() => {
      setupTestContext();
    });

    it("returns token counts for no modelUsage", () => {
      actions.config.setModel("unknown-model");
      const result = getPrettyTokenUsage();
      assert.equal(result, "0 tokens in session");
    });

    it("returns token counts for modelUsage with no pricing configured", () => {
      actions.config.setModel("unknown-model");
      appendModelUsage({
        inputTokens: 100,
        outputTokens: 50,
        inputTokenDetails: {
          cacheReadTokens: 25,
          cacheWriteTokens: 10,
        },
      } as LanguageModelUsage);
      const result = getPrettyTokenUsage();
      assert.equal(result, "150 tokens in session");
    });

    it("formats token counts with commas for numbers above 999", () => {
      actions.config.setModel("unknown-model");
      appendModelUsage({
        inputTokens: 1_500,
        outputTokens: 2_500,
        inputTokenDetails: {
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      } as LanguageModelUsage);
      const result = getPrettyTokenUsage();
      assert.equal(result, "4,000 tokens in session");
    });

    it("formats token counts with commas for very large numbers", () => {
      actions.config.setModel("unknown-model");
      appendModelUsage({
        inputTokens: 1_234_567,
        outputTokens: 9_876_543,
        inputTokenDetails: {
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      } as LanguageModelUsage);
      const result = getPrettyTokenUsage();
      assert.equal(result, "11,111,110 tokens in session");
    });

    it("accumulates token counts across multiple modelUsage and formats with commas", () => {
      actions.config.setModel("unknown-model");
      appendModelUsage({
        inputTokens: 50_000,
        outputTokens: 10_000,
        inputTokenDetails: {
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      } as LanguageModelUsage);
      appendModelUsage({
        inputTokens: 125_000,
        outputTokens: 25_000,
        inputTokenDetails: {
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      } as LanguageModelUsage);
      const result = getPrettyTokenUsage();
      assert.equal(result, "210,000 tokens in session");
    });
  });
});

describe("usage persistence", () => {
  beforeEach(() => {
    setupTestContext();
    mock.method(dbDeps, "open", () => new DatabaseSync(":memory:"));
    closeDatabase();
    actions.config.setModel("gpt-4");
    actions.config.setPricingPerModel({
      "gpt-4": {
        inputPerMillion: 1,
        outputPerMillion: 5,
        cacheReadPerMillion: 0.25,
        cacheWritePerMillion: 1.25,
      },
    });
    actions.config.setUsageLimit({ duration: "60m", dollarAmount: 10 });
  });

  afterEach(() => {
    closeDatabase();
    mock.restoreAll();
  });

  it("records a call so a later startup sees it", () => {
    mock.method(Date, "now", () => 1_000);

    appendModelUsage({
      inputTokens: 100,
      outputTokens: 50,
      inputTokenDetails: { cacheReadTokens: 10, cacheWriteTokens: 5 },
    } as LanguageModelUsage);

    actions.usage.setModelUsageForLimitWindow({});
    syncInitialModelUsageForLimitWindow();

    assert.deepStrictEqual(getState().usage.modelUsageForLimitWindow, {
      "gpt-4": [
        {
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 10,
          cacheWriteTokens: 5,
          date: 1_000,
        },
      ],
    });
  });

  it("drops records older than the window on startup", () => {
    let now = 1_000;
    mock.method(Date, "now", () => now);

    appendModelUsage({
      inputTokens: 10,
      outputTokens: 0,
      inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
    } as LanguageModelUsage);

    now = 3_600_000 + 2_000;
    appendModelUsage({
      inputTokens: 20,
      outputTokens: 0,
      inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
    } as LanguageModelUsage);

    actions.usage.setModelUsageForLimitWindow({});
    syncInitialModelUsageForLimitWindow();

    assert.deepStrictEqual(getState().usage.modelUsageForLimitWindow, {
      "gpt-4": [
        {
          inputTokens: 20,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          date: 3_602_000,
        },
      ],
    });
  });

  it("drops records per duration suffix", () => {
    const cases = [
      ["100s", 100_000],
      ["10m", 600_000],
      ["2h", 7_200_000],
      ["3d", 259_200_000],
    ] as const;

    for (const [duration, windowMs] of cases) {
      setupFakeDatabase();
      actions.resetState();
      actions.config.setModel("gpt-4");
      actions.config.setPricingPerModel({
        "gpt-4": {
          inputPerMillion: 1,
          outputPerMillion: 5,
          cacheReadPerMillion: 0.25,
          cacheWritePerMillion: 1.25,
        },
      });
      actions.config.setUsageLimit({ duration, dollarAmount: 10 });

      mock.method(Date, "now", () => 2_000_000_000 - windowMs - 1);
      appendModelUsage({
        inputTokens: 5,
        outputTokens: 0,
        inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
      } as LanguageModelUsage);

      mock.method(Date, "now", () => 2_000_000_000 - windowMs + 1);
      appendModelUsage({
        inputTokens: 7,
        outputTokens: 0,
        inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
      } as LanguageModelUsage);

      mock.method(Date, "now", () => 2_000_000_000);

      actions.usage.setModelUsageForLimitWindow({});
      syncInitialModelUsageForLimitWindow();

      assert.deepStrictEqual(getState().usage.modelUsageForLimitWindow, {
        "gpt-4": [
          {
            inputTokens: 7,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            date: 2_000_000_000 - windowMs + 1,
          },
        ],
      });
    }
  });

  it("keeps a record exactly at the window boundary", () => {
    mock.method(Date, "now", () => 2_000_000_000 - 3_600_000);

    appendModelUsage({
      inputTokens: 10,
      outputTokens: 0,
      inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
    } as LanguageModelUsage);

    mock.method(Date, "now", () => 2_000_000_000);

    actions.usage.setModelUsageForLimitWindow({});
    syncInitialModelUsageForLimitWindow();

    assert.deepStrictEqual(getState().usage.modelUsageForLimitWindow, {
      "gpt-4": [
        {
          inputTokens: 10,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          date: 1_996_400_000,
        },
      ],
    });
  });

  it("records nothing when the model has no pricing configured", () => {
    mock.method(Date, "now", () => 1_000);
    actions.config.setPricingPerModel({});

    appendModelUsage({
      inputTokens: 10,
      outputTokens: 0,
      inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
    } as LanguageModelUsage);

    actions.config.setPricingPerModel({
      "gpt-4": {
        inputPerMillion: 1,
        outputPerMillion: 5,
        cacheReadPerMillion: 0.25,
        cacheWritePerMillion: 1.25,
      },
    });
    actions.usage.setModelUsageForLimitWindow({});
    syncInitialModelUsageForLimitWindow();

    assert.deepStrictEqual(getState().usage.modelUsageForLimitWindow, {});
  });

  it("records nothing when no usage limit is configured", () => {
    mock.method(Date, "now", () => 1_000);
    actions.config.setUsageLimit(undefined);

    appendModelUsage({
      inputTokens: 10,
      outputTokens: 0,
      inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
    } as LanguageModelUsage);

    actions.config.setUsageLimit({ duration: "60m", dollarAmount: 10 });
    actions.usage.setModelUsageForLimitWindow({});
    syncInitialModelUsageForLimitWindow();

    assert.deepStrictEqual(getState().usage.modelUsageForLimitWindow, {});
  });
});
