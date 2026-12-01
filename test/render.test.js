import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { describe } from "node:test";
import { parseEmailText, renderEmail } from "../src/render.js";

describe("email rendering", () => {
  for (const filename of [
    "brief-riverline-email.txt",
    "compliant-email.txt",
  ]) {
    test(`round-trips ${filename}`, () => {
      const original = readFileSync(
        new URL(`../examples/${filename}`, import.meta.url),
        "utf8",
      ).trim();
      assert.equal(renderEmail(parseEmailText(original)), original);
    });
  }

  test("renders body text without a greeting or sign-off", () => {
    const email = {
      greeting: "",
      paragraphs: [{ sentences: ["First sentence.", "Second sentence?"] }],
      signoff: "",
    };
    assert.equal(renderEmail(email), "First sentence. Second sentence?");
  });

  test("parses empty and whitespace-only text", () => {
    for (const text of ["", " \n\t "]) {
      assert.deepEqual(parseEmailText(text), { greeting: "", paragraphs: [], signoff: "" });
    }
  });

  test("does not mistake a short final paragraph for a sign-off", () => {
    const parsed = parseEmailText("We help teams.\n\nA concise final ask?");
    assert.equal(parsed.signoff, "");
    assert.equal(parsed.paragraphs.at(-1).sentences[0], "A concise final ask?");
  });

  test("renders missing greeting and sign-off and zero paragraphs", () => {
    assert.equal(renderEmail({ paragraphs: [] }), "");
    assert.equal(renderEmail({ paragraphs: [{ sentences: ["Body."] }] }), "Body.");
  });
});
