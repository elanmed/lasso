import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ConfigSchema,
  DefaultedConfigSchema,
  defaultConfig,
  isSameKey,
} from "./schemas.ts";

describe("config-types", () => {
  it("ConfigSchema and DefaultedConfigSchema have the same keys", () => {
    assert.deepStrictEqual(
      Object.keys(ConfigSchema.shape).sort(),
      Object.keys(DefaultedConfigSchema.shape).sort(),
    );
  });
  describe("isSameKey", () => {
    describe("matching keys", () => {
      it("returns true when missing modifier fields match false ones", () => {
        assert.equal(
          isSameKey(
            { name: "g", ctrl: true },
            { name: "g", ctrl: true, meta: false, shift: false },
          ),
          true,
        );
      });

      it("returns true when all fields match", () => {
        assert.equal(
          isSameKey(
            { name: "e", ctrl: true, meta: false, shift: false },
            { name: "e", ctrl: true, meta: false, shift: false },
          ),
          true,
        );
      });
    });

    describe("differing keys", () => {
      it("returns false when name differs", () => {
        assert.equal(
          isSameKey(
            { name: "e", ctrl: true, meta: false, shift: false },
            { name: "x", ctrl: true, meta: false, shift: false },
          ),
          false,
        );
      });

      it("returns false when ctrl differs", () => {
        assert.equal(
          isSameKey(
            { name: "e", ctrl: true, meta: false, shift: false },
            { name: "e", ctrl: false, meta: false, shift: false },
          ),
          false,
        );
      });

      it("returns false when meta differs", () => {
        assert.equal(
          isSameKey(
            { name: "x", ctrl: false, meta: true, shift: false },
            { name: "x", ctrl: false, meta: false, shift: false },
          ),
          false,
        );
      });

      it("returns false when shift differs", () => {
        assert.equal(
          isSameKey(
            { name: "x", ctrl: false, meta: false, shift: true },
            { name: "x", ctrl: false, meta: false, shift: false },
          ),
          false,
        );
      });
    });
  });

  describe("editorPaneHeight", () => {
    const schema = ConfigSchema.shape.editorPaneHeight;

    it("accepts a height of one row", () => {
      assert.deepStrictEqual(schema.safeParse(1).data, 1);
    });

    it("accepts null", () => {
      assert.deepStrictEqual(schema.safeParse(null).data, null);
    });

    it("rejects zero rows", () => {
      assert.strictEqual(schema.safeParse(0).success, false);
    });

    it("rejects a fractional height", () => {
      assert.strictEqual(schema.safeParse(1.5).success, false);
    });

    it("defaults to null", () => {
      assert.strictEqual(defaultConfig.editorPaneHeight, null);
    });
  });

  describe("dingDelay", () => {
    const schema = ConfigSchema.shape.dingDelay;

    it("accepts a zero delay", () => {
      assert.deepStrictEqual(schema.safeParse(0).data, 0);
    });

    it("rejects a negative delay", () => {
      assert.strictEqual(schema.safeParse(-1).success, false);
    });

    it("rejects a fractional delay", () => {
      assert.strictEqual(schema.safeParse(1.5).success, false);
    });

    it("defaults to three seconds", () => {
      assert.strictEqual(defaultConfig.dingDelay, 3000);
    });
  });

  describe("dingCommand", () => {
    const schema = ConfigSchema.shape.dingCommand;

    it("accepts a command", () => {
      assert.deepStrictEqual(
        schema.safeParse("afplay /System/Library/Sounds/Glass.aiff").data,
        "afplay /System/Library/Sounds/Glass.aiff",
      );
    });

    it("accepts null", () => {
      assert.deepStrictEqual(schema.safeParse(null).data, null);
    });

    it("rejects an empty command", () => {
      assert.strictEqual(schema.safeParse("").success, false);
    });

    it("defaults to null", () => {
      assert.strictEqual(defaultConfig.dingCommand, null);
    });
  });

  describe("dingOnIdle", () => {
    const schema = ConfigSchema.shape.dingOnIdle;

    it("accepts a boolean", () => {
      assert.deepStrictEqual(schema.safeParse(false).data, false);
    });

    it("rejects a non-boolean", () => {
      assert.strictEqual(schema.safeParse("yes").success, false);
    });

    it("defaults to off", () => {
      assert.strictEqual(defaultConfig.dingOnIdle, false);
    });
  });

  describe("messageQueueDelimiter", () => {
    const schema = ConfigSchema.shape.messageQueueDelimiter;

    it("accepts a token with no surrounding whitespace", () => {
      assert.deepStrictEqual(schema.safeParse("..").data, "..");
    });

    it("accepts a token with internal spaces", () => {
      assert.deepStrictEqual(schema.safeParse(".. ..").data, ".. ..");
    });

    it("rejects an empty token", () => {
      assert.strictEqual(schema.safeParse("").success, false);
    });

    it("rejects a token with a newline", () => {
      assert.strictEqual(schema.safeParse("..\n").success, false);
    });

    it("rejects a token with leading whitespace", () => {
      assert.strictEqual(schema.safeParse(" ..").success, false);
    });

    it("rejects a token with trailing whitespace", () => {
      assert.strictEqual(schema.safeParse(".. ").success, false);
    });
  });

  describe("contextWindowPerModel", () => {
    const schema = ConfigSchema.shape.contextWindowPerModel;

    it("accepts a context window equal to the minimum", () => {
      const result = schema.safeParse({ "test-model": 40_000 });
      assert.deepStrictEqual(result.data, { "test-model": 40_000 });
    });

    it("accepts a null context window", () => {
      const result = schema.safeParse({ "test-model": null });
      assert.deepStrictEqual(result.data, { "test-model": null });
    });

    it("rejects a context window below the minimum", () => {
      const result = schema.safeParse({ "test-model": 39_999 });
      assert.strictEqual(result.success, false);
    });
  });
});
