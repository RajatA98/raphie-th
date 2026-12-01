import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { applyMechanicalFixes } from "../src/fix.js";
import { validateEmail } from "../src/validate.js";

const makeEmail = (sentences, options = {}) => ({
  greeting: options.greeting ?? "Hi Jane,",
  paragraphs: [{ sentences }],
  signoff: options.signoff ?? "Best,\nRaphie",
});
const sentenceText = (email) => email.paragraphs[0].sentences.join(" ");

describe("mechanical email fixes", () => {
  test("replaces dash characters with comma spacing", () => {
    const result = applyMechanicalFixes(makeEmail(["Raphie\u2014helps \u2013 teams\u2015today."]));
    assert.equal(sentenceText(result.email), "Raphie, helps, teams, today.");
    assert(result.applied.includes("Replace long dashes"));
  });

  test("preserves digit ranges and removes dangling dash punctuation", () => {
    assert.equal(sentenceText(applyMechanicalFixes(makeEmail(["Open 9\u20135 daily."])).email),
      "Open 9-5 daily.");
    assert.equal(sentenceText(applyMechanicalFixes(makeEmail(["Teams, \u2014 and agents."])).email),
      "Teams, and agents.");
    assert.equal(sentenceText(applyMechanicalFixes(makeEmail(["We help teams \u2014."])).email),
      "We help teams.");
    assert.equal(sentenceText(applyMechanicalFixes(makeEmail(["\u2014 We help."])).email),
      "We help.");
  });

  test("does not swallow sign-off line breaks while fixing dashes", () => {
    const result = applyMechanicalFixes(makeEmail(["We help."], {
      signoff: "Best \u2014\nRaphie",
    }));
    assert.equal(result.email.signoff, "Best\nRaphie");
  });

  test("replaces fantastic with strong", () => {
    const result = applyMechanicalFixes(makeEmail(["This is fantastic work."]));
    assert.equal(sentenceText(result.email), "This is strong work.");
    assert(result.applied.includes("Replace fantastic"));
  });

  test("replaces fantastically with strongly", () => {
    const result = applyMechanicalFixes(makeEmail(["We work fantastically well."]));
    assert.equal(sentenceText(result.email), "We work strongly well.");
  });

  test("keeps capitalization when replacing Fantastic", () => {
    const result = applyMechanicalFixes(makeEmail(["Fantastic teams automate tickets."]));
    assert.equal(sentenceText(result.email), "Strong teams automate tickets.");
  });

  test("replaces exclamation marks after the first across the whole email", () => {
    const result = applyMechanicalFixes(makeEmail(["Hello! Thank you! Would you call!?"]));
    assert.equal(sentenceText(result.email), "Hello! Thank you. Would you call?");
    assert(result.applied.includes("Limit exclamation marks"));
  });

  test("cleans repeated and mixed end punctuation around exclamation marks", () => {
    const mixedPunctuation = applyMechanicalFixes(
      makeEmail(["Would you be open to a call!?"]),
    );
    assert.equal(sentenceText(mixedPunctuation.email), "Would you be open to a call?");
    assert.equal(sentenceText(applyMechanicalFixes(makeEmail(["We help!!"])).email), "We help!");
    assert.equal(sentenceText(applyMechanicalFixes(makeEmail(["Hi!", "We help!!"])).email),
      "Hi! We help.");
  });

  test("removes a banned opener and capitalizes the next word", () => {
    const result = applyMechanicalFixes(makeEmail(["Furthermore, we can help."]));
    assert.equal(sentenceText(result.email), "We can help.");
    assert(result.applied.includes("Remove banned opener"));
  });

  test("returns a clean email with no fixes applied", () => {
    const email = makeEmail(["Raphie helps teams."]);
    const result = applyMechanicalFixes(email);
    assert.deepEqual(result.email, email);
    assert.deepEqual(result.applied, []);
  });

  test("does not mutate its input", () => {
    const email = makeEmail(["Furthermore, this is fantastic!"]);
    const before = structuredClone(email);
    applyMechanicalFixes(email);
    assert.deepEqual(email, before);
  });

  test("fixed email has no block from the six brief rules", () => {
    const result = applyMechanicalFixes(makeEmail([
      "Furthermore, Fantastic support helps teams\u2014quickly!",
      "Raphie automates repetitive tickets and speeds resolution, helping agents!",
      "Would you take a short call?",
    ]));
    const blockedRules = [
      "em_dash", "fantastic", "exclamation_marks", "banned_opener",
      "repeated_opener", "sentence_length",
    ];
    const remaining = validateEmail(result.email).blocks.filter((item) =>
      blockedRules.includes(item.rule));
    assert.deepEqual(remaining, []);
  });

  test("does not create a repeated opener when removing a banned opener", () => {
    const result = applyMechanicalFixes(makeEmail([
      "We help.",
      "Furthermore, we help more.",
      "Would you take a call?",
    ]));
    assert.equal(sentenceText(result.email),
      "We help. Furthermore, we help more. Would you take a call?");
    assert(!result.applied.includes("Remove banned opener"));
    assert(!validateEmail(result.email).blocks.some((item) => item.rule === "repeated_opener"));
    assert(validateEmail(result.email).blocks.some((item) => item.rule === "banned_opener"));
  });

  test("does not apply a banned-opener fix if no meaningful text remains", () => {
    const result = applyMechanicalFixes(makeEmail(["Furthermore,"]));
    assert.equal(sentenceText(result.email), "Furthermore,");
    assert(!result.applied.includes("Remove banned opener"));
  });

  test("tolerates missing greeting and sign-off", () => {
    const result = applyMechanicalFixes({ paragraphs: [{ sentences: ["We help."] }] });
    assert.equal(result.email.greeting, "");
    assert.equal(result.email.signoff, "");
  });

  test("shares the validator's fantastic match rule", () => {
    const result = applyMechanicalFixes(makeEmail(["Fantastically useful."]));
    assert.equal(findRule(result.email, "fantastic"), undefined);
  });
});

function findRule(email, rule) {
  return validateEmail(email).blocks.find((item) => item.rule === rule);
}
