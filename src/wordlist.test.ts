import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { wordlist } from "./wordlist.ts";

describe("wordlist", () => {
  it("holds a thousand words", () => {
    assert.equal(wordlist.length, 1000);
  });

  it("holds no duplicate", () => {
    const duplicates = wordlist.filter(
      (word, index) => wordlist.indexOf(word) !== index,
    );
    assert.deepStrictEqual(duplicates, []);
  });

  it("is sorted", () => {
    assert.deepStrictEqual(wordlist, [...wordlist].sort());
  });

  it("holds only lowercase words of three to nine letters", () => {
    assert.deepStrictEqual(
      wordlist.filter((word) => !/^[a-z]{3,9}$/.test(word)),
      [],
    );
  });
});
