import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { countWords, firstWord, splitSentences } from "../src/text.js";

describe("text helpers", () => {
  test("countWords handles empty and whitespace-only input", () => {
    assert.equal(countWords(""), 0);
    assert.equal(countWords(" \n\t "), 0);
  });

  test("countWords treats a hyphenated time as one token", () => {
    assert.equal(countWords("15-minute call"), 2);
  });

  test("firstWord strips leading and trailing punctuation and quotes", () => {
    assert.equal(firstWord("  “Raphie's offer.”  "), "raphie's");
  });

  test("firstWord returns an empty string for empty input", () => {
    assert.equal(firstWord(""), "");
  });

  test("splitSentences keeps titles with the following name", () => {
    assert.deepEqual(splitSentences("Dr. Smith helps teams. Next sentence."), [
      "Dr. Smith helps teams.",
      "Next sentence.",
    ]);
  });

  test("splitSentences rejoins an abbreviation before a lowercase word", () => {
    assert.deepEqual(splitSentences("Teams answer e.g. withdrawals quickly."), [
      "Teams answer e.g. withdrawals quickly.",
    ]);
  });

  test("splitSentences keeps decimal percentages intact", () => {
    assert.deepEqual(splitSentences("The change was 3.5% overall."), [
      "The change was 3.5% overall.",
    ]);
  });

  test("splitSentences keeps U.S. inside a sentence", () => {
    assert.deepEqual(splitSentences("U.S. requirements shape the work."), [
      "U.S. requirements shape the work.",
    ]);
  });

  test("splitSentences handles newlines between sentences", () => {
    assert.deepEqual(splitSentences("First sentence.\nSecond sentence."), [
      "First sentence.",
      "Second sentence.",
    ]);
  });
});
