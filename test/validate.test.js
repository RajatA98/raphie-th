import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { describe } from "node:test";
import { parseEmailText } from "../src/render.js";
import { RULE_IDS, validateEmail } from "../src/validate.js";

const makeEmail = (sentences, options = {}) => ({
  greeting: options.greeting ?? "Hi Jane,",
  paragraphs: (options.paragraphs ?? [sentences]).map((items) => ({
    sentences: items,
  })),
  signoff: options.signoff ?? "Best,\nRaphie",
});
const find = (result, rule) =>
  [...result.blocks, ...result.warnings].find((item) => item.rule === rule);
const passingBody = [
  "Raphie automates tickets and speeds resolution for Riverline Sportsbook, helping agents.",
  "Would you be open to a short call?",
];

describe("email validation", () => {
  test("exports every rule id", () => {
    assert.deepEqual(RULE_IDS, [
      "em_dash", "fantastic", "exclamation_marks", "banned_opener",
      "repeated_opener", "sentence_length", "company_name", "call_ask",
      "contact_details", "unsupported_number", "tone_opener", "signoff",
      "value_proposition", "description_grounding", "unsupported_region",
      "unsupported_crypto", "ai_tell",
    ]);
  });

  test("accepts a minimal clean email", () => {
    assert.deepEqual(validateEmail(makeEmail(passingBody), {
      companyName: "Riverline Sportsbook",
      description: "Sportsbook withdrawals",
      tone: "direct",
    }), { blocks: [], warnings: [] });
  });

  test("blocks each prohibited dash character at its body location", () => {
    for (const dash of ["\u2014", "\u2013", "\u2015"]) {
      const email = makeEmail([
        `Raphie helps${dash}teams.`,
        "Would you take a call?",
      ]);
      const violation = find(validateEmail(email), "em_dash");
      assert.equal(violation.severity, "block");
      assert.deepEqual([violation.paragraph, violation.sentence], [1, 1]);
    }
  });

  test("allows an email without prohibited dashes", () => {
    assert.equal(find(validateEmail(makeEmail(passingBody)), "em_dash"), undefined);
  });

  test("blocks fantastic in mixed case", () => {
    const email = makeEmail(["This is FANTASTIC.", ...passingBody.slice(1)]);
    const violation = find(validateEmail(email), "fantastic");
    assert.equal(violation.severity, "block");
  });

  test("allows the banned word when it is absent", () => {
    assert.equal(find(validateEmail(makeEmail(passingBody)), "fantastic"), undefined);
  });

  test("blocks two exclamation marks in the whole email", () => {
    const email = makeEmail(["Hello! Thanks!", "Would you take a call?"]);
    const violation = find(validateEmail(email), "exclamation_marks");
    assert.equal(violation.severity, "block");
    assert.match(violation.message, /2/);
  });

  test("allows exactly one exclamation mark", () => {
    const email = makeEmail(["Hello!", "Would you take a call?"]);
    assert.equal(find(validateEmail(email), "exclamation_marks"), undefined);
  });

  test("blocks a sentence starting with Furthermore", () => {
    const email = makeEmail([
      "Furthermore, we can help.",
      "Would you take a call?",
    ]);
    const violation = find(validateEmail(email), "banned_opener");
    assert.equal(violation.severity, "block");
    assert.deepEqual([violation.paragraph, violation.sentence], [1, 1]);
  });

  test("allows a sentence without a banned opener", () => {
    assert.equal(find(validateEmail(makeEmail(passingBody)), "banned_opener"), undefined);
  });

  test("checks repeated openers across paragraph boundaries", () => {
    const email = makeEmail([], {
      paragraphs: [
        ["Raphie helps teams."],
        ["Raphie automates tickets."],
        ["Would you take a call?"],
      ],
    });
    const violation = find(validateEmail(email), "repeated_opener");
    assert.equal(violation.severity, "block");
    assert.deepEqual([violation.paragraph, violation.sentence], [2, 1]);
  });

  test("allows consecutive sentences with different openers", () => {
    assert.equal(find(validateEmail(makeEmail(passingBody)), "repeated_opener"), undefined);
  });

  test("splits caller-supplied sentence items before checking opener and length rules", () => {
    const combined = ["We help teams. Additionally we help more.",
      "Additionally we can help more.", "Would you take a call?"];
    const result = validateEmail(makeEmail(combined));
    assert.equal(find(result, "banned_opener").sentence, 1);
    assert.equal(find(result, "repeated_opener").sentence, 2);

    const twoShortSentences = [`${Array(20).fill("word").join(" ")}. ${Array(20)
      .fill("Other").join(" ")}.`, "Would you take a call?"];
    assert.equal(find(validateEmail(makeEmail(twoShortSentences)), "sentence_length"), undefined);
  });

  test("ignores empty body sentence items for opener chains and final ask location", () => {
    const email = makeEmail(["", "  ", "We help teams.", "", "Would you take a call?"]);
    assert.equal(find(validateEmail(email), "repeated_opener"), undefined);
    assert.equal(find(validateEmail(email), "call_ask"), undefined);
    const noAsk = makeEmail(["", "We help teams.", "  "]);
    assert.deepEqual([find(validateEmail(noAsk), "call_ask").paragraph,
      find(validateEmail(noAsk), "call_ask").sentence], [1, 1]);
  });

  test("checks tone values safely and keeps call duration exemption positional", () => {
    assert.doesNotThrow(() => validateEmail(makeEmail(passingBody), { tone: "unknown" }));
    const result = validateEmail(makeEmail([
      "A 15 minute call and 15 people.",
      "Would you take a call?",
    ]));
    assert.equal(find(result, "unsupported_number").message, "Unsupported number: 15");
  });

  test("validates an email with zero paragraphs", () => {
    assert.doesNotThrow(() => validateEmail({ greeting: "", paragraphs: [], signoff: "" }));
    assert.equal(find(validateEmail({ greeting: "", paragraphs: [], signoff: "" }),
      "call_ask").sentence, undefined);
  });

  test("allows a sentence with exactly 30 words", () => {
    const sentence = Array(30).fill("word").join(" ") + ".";
    const email = makeEmail([sentence, "Would you take a call?"]);
    assert.equal(find(validateEmail(email), "sentence_length"), undefined);
  });

  test("blocks a 31-word sentence and reports its location", () => {
    const sentence = Array(31).fill("word").join(" ") + ".";
    const email = makeEmail([sentence, "Would you take a call?"]);
    const violation = find(validateEmail(email), "sentence_length");
    assert.equal(violation.severity, "block");
    assert.match(violation.message, /31 words/);
    assert.deepEqual([violation.paragraph, violation.sentence], [1, 1]);
  });

  test("requires the company name without case sensitivity", () => {
    const result = validateEmail(makeEmail(passingBody), {
      companyName: "riverline sportsbook",
    });
    assert.equal(find(result, "company_name"), undefined);
  });

  test("blocks when the company name is missing", () => {
    const result = validateEmail(makeEmail(passingBody), {
      companyName: "Other Company",
    });
    const violation = find(result, "company_name");
    assert.equal(violation.severity, "block");
  });

  test("blocks when the last sentence is a statement", () => {
    const violation = find(validateEmail(makeEmail([
      "Raphie helps teams.",
      "We can speak next week.",
    ])), "call_ask");
    assert.equal(violation.severity, "block");
    assert.deepEqual([violation.paragraph, violation.sentence], [1, 2]);
  });

  test("blocks a question that has no call-related word", () => {
    const violation = find(validateEmail(makeEmail([
      "Raphie helps teams.",
      "Would this be useful?",
    ])), "call_ask");
    assert.equal(violation.severity, "block");
    assert.deepEqual([violation.paragraph, violation.sentence], [1, 2]);
  });

  test("allows a call-related question as the final sentence", () => {
    assert.equal(find(validateEmail(makeEmail(passingBody)), "call_ask"), undefined);
  });

  test("warns on a wrong warm tone opener", () => {
    const violation = find(validateEmail(makeEmail(passingBody), { tone: "warm" }), "tone_opener");
    assert.equal(violation.severity, "warn");
    assert.deepEqual([violation.paragraph, violation.sentence], [1, 1]);
  });

  test("accepts a warm opener", () => {
    const email = makeEmail([
      "Hope your week is going well.",
      ...passingBody,
    ]);
    assert.equal(find(validateEmail(email), "tone_opener"), undefined);
  });

  test("warns on a pleasantry in the direct tone", () => {
    const email = makeEmail([
      "Hope your week is going well.",
      ...passingBody,
    ]);
    const violation = find(validateEmail(email, { tone: "direct" }), "tone_opener");
    assert.equal(violation.severity, "warn");
  });

  test("accepts a direct opener", () => {
    assert.equal(
      find(validateEmail(makeEmail(passingBody), { tone: "direct" }), "tone_opener"),
      undefined,
    );
  });

  test("warns when the warm sign-off does not match", () => {
    const email = makeEmail(passingBody, { signoff: "Best,\nRaphie" });
    const violation = find(validateEmail(email, { tone: "warm" }), "signoff");
    assert.equal(violation.severity, "warn");
  });

  test("accepts the warm sign-off", () => {
    const email = makeEmail(passingBody, { signoff: "Warm regards,\nRaphie" });
    assert.equal(find(validateEmail(email, { tone: "warm" }), "signoff"), undefined);
  });

  test("warns when the direct sign-off does not match", () => {
    const email = makeEmail(passingBody, { signoff: "Warm regards,\nRaphie" });
    const violation = find(validateEmail(email, { tone: "direct" }), "signoff");
    assert.equal(violation.severity, "warn");
  });

  test("accepts the direct sign-off", () => {
    const result = validateEmail(makeEmail(passingBody), { tone: "direct" });
    assert.equal(find(result, "signoff"), undefined);
  });

  test("warns when fewer than three value themes appear", () => {
    const email = makeEmail(["Raphie helps teams.", "Would you take a call?"]);
    const violation = find(validateEmail(email), "value_proposition");
    assert.equal(violation.severity, "warn");
  });

  test("accepts three value themes", () => {
    assert.equal(find(validateEmail(makeEmail(passingBody)), "value_proposition"), undefined);
  });

  test("warns when the description has no matching key term", () => {
    const result = validateEmail(makeEmail(passingBody), {
      description: "regulated withdrawals",
    });
    const violation = find(result, "description_grounding");
    assert.equal(violation.severity, "warn");
  });

  test("accepts description words by their first five letters", () => {
    const email = makeEmail([
      "Raphie automates withdrawals.",
      "Would you take a call?",
    ]);
    const result = validateEmail(email, { description: "withdrawal volume" });
    assert.equal(find(result, "description_grounding"), undefined);
  });

  test("integrates contact and unsupported-number fact checks", () => {
    const email = makeEmail([
      "Visit https://example.com for 40% growth.",
      "Would you take a call?",
    ]);
    const result = validateEmail(email);
    assert.equal(find(result, "contact_details").severity, "block");
    assert.equal(find(result, "unsupported_number").severity, "block");
  });

  test("parses brief sample with exactly one 32-word block", () => {
    const text = readFileSync(
      new URL("../examples/brief-riverline-email.txt", import.meta.url),
      "utf8",
    );
    const result = validateEmail(parseEmailText(text));
    assert.equal(result.blocks.length, 1);
    assert.equal(result.blocks[0].rule, "sentence_length");
    assert.match(result.blocks[0].message, /32 words/);
  });

  test("accepts the compliant sample with its supplied context", () => {
    const text = readFileSync(new URL("../examples/compliant-email.txt", import.meta.url), "utf8");
    const description = readFileSync(
      new URL("../examples/riverline-direct.txt", import.meta.url),
      "utf8",
    ).split("\n")[2];
    assert.deepEqual(validateEmail(parseEmailText(text), {
      companyName: "Riverline Sportsbook",
      description,
      tone: "direct",
    }), { blocks: [], warnings: [] });
  });
});
