import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { drawSessionId } from "./sessionId.ts";

function makeRandomIndex(indices: number[]) {
  const lengths: number[] = [];
  const remaining = [...indices];

  return {
    lengths,
    randomIndex: (length: number) => {
      lengths.push(length);
      const index = remaining.shift();
      if (index === undefined) throw new Error("ran out of indices");
      return index;
    },
  };
}

describe("drawSessionId", () => {
  it("joins three words drawn from the list", () => {
    const { randomIndex } = makeRandomIndex([0, 1, 2]);

    assert.deepStrictEqual(drawSessionId(randomIndex), "ability-able-abroad");
  });

  it("draws again when a word is already in the id", () => {
    const { randomIndex } = makeRandomIndex([1, 1, 0, 2]);

    assert.deepStrictEqual(drawSessionId(randomIndex), "able-ability-abroad");
  });

  it("asks for an index within the list", () => {
    const { lengths, randomIndex } = makeRandomIndex([10, 200, 999]);

    assert.deepStrictEqual(drawSessionId(randomIndex), "acrobat-control-zone");
    assert.deepStrictEqual(lengths, [1000, 1000, 1000]);
  });

  it("shapes the id as three lowercase words", () => {
    const { randomIndex } = makeRandomIndex([3, 2, 1]);

    assert.deepStrictEqual(
      /^[a-z]{3,9}(-[a-z]{3,9}){2}$/.test(drawSessionId(randomIndex)),
      true,
    );
  });
});
