import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { describe } from "node:test";
import { countWords, splitSentences } from "../src/text.js";

describe("email guidelines", () => {
  test("obey their own dash, exclamation, and 25-word sentence limits", () => {
    const source = readFileSync(new URL("../prompts/email-guidelines.md", import.meta.url), "utf8");
    const withoutComments = source.replace(/<!--[\s\S]*?-->/g, "");
    const withoutTableRows = withoutComments.replace(/^\|.*\|\s*$/gm, "");
    assert.doesNotMatch(withoutTableRows, /[\u2014\u2013\u2015]/u);
    assert.doesNotMatch(withoutTableRows, /!/u);
    for (const sentence of splitSentences(withoutTableRows)) {
      assert.ok(countWords(sentence) <= 25, `${countWords(sentence)} words: ${sentence}`);
    }
  });
});
