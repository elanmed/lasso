import { assertAtBuildtime } from "./asserts.ts";
import { wordlist } from "./wordlist.ts";

const WORDS_PER_ID = 3;

export function drawSessionId(randomIndex: (length: number) => number) {
  const words: string[] = [];

  while (words.length < WORDS_PER_ID) {
    const word = wordlist.at(randomIndex(wordlist.length));
    assertAtBuildtime(word !== undefined);

    if (!words.includes(word)) words.push(word);
  }

  return words.join("-");
}
