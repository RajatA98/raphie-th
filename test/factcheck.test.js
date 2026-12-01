import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { checkFacts } from "../src/factcheck.js";

const makeEmail = (sentence, options = {}) => ({
  greeting: options.greeting ?? "Hi Jane,",
  paragraphs: [{ sentences: [sentence] }],
  signoff: options.signoff ?? "Best,\nRaphie",
});
const violations = (email, context = {}) => checkFacts(email, context);
const rules = (email, context = {}) =>
  violations(email, context).map((item) => item.rule);

describe("fact checking", () => {
  test("does not flag company Bet365 as an unsupported number", () => {
    assert.deepEqual(rules(makeEmail("Bet365 automates tickets."), { companyName: "Bet365" }), []);
  });

  test("does not flag company Bet365 US or its supported US region", () => {
    assert.deepEqual(
      rules(makeEmail("Bet365 US automates tickets."), { companyName: "Bet365 US" }),
      [],
    );
  });

  test("does not flag crypto when the description contains crypto", () => {
    assert.deepEqual(
      rules(makeEmail("Crypto teams automate tickets."), { description: "crypto company" }),
      [],
    );
  });

  test("does not flag US when the description contains US", () => {
    assert.deepEqual(
      rules(makeEmail("US teams automate tickets."), { description: "US operator" }),
      [],
    );
  });

  test("blocks a percentage without supporting input", () => {
    const violation = checkFacts(makeEmail("We reduce tickets by 40%."))[0];
    assert.equal(violation.rule, "unsupported_number");
    assert.equal(violation.severity, "block");
    assert.deepEqual([violation.paragraph, violation.sentence], [1, 1]);
  });

  test("allows a percentage present in the description", () => {
    assert.deepEqual(rules(makeEmail("We saw 40% growth."), { description: "40% growth" }), []);
  });

  test("allows a percentage when its number is present in the description", () => {
    assert.deepEqual(rules(makeEmail("We saw 40% growth."), { description: "40 growth" }), []);
  });

  test("matches whole number tokens rather than number substrings", () => {
    const email = makeEmail("5 agents grew 3 over 20 years, or 36 in total.");
    const matches = checkFacts(email, {
      companyName: "Bet365",
      description: "We run a 24/7 desk with 1,000 agents and 3.5% churn since 2015",
    }).filter((item) => item.rule === "unsupported_number");
    assert.deepEqual(matches.map((item) => item.message), [
      "Unsupported number: 5",
      "Unsupported number: 3",
      "Unsupported number: 20",
      "Unsupported number: 36",
    ]);
  });

  test("normalizes grouped numbers and supports company digits as whole tokens", () => {
    assert.deepEqual(rules(makeEmail("Bet365 has 1,000 agents and 40%."), {
      companyName: "Bet365",
      description: "1000 agents and 40",
    }), []);
  });

  test("allows a 15-minute call without number support", () => {
    assert.deepEqual(rules(makeEmail("Would you take a 15-minute call?")), []);
  });

  test("blocks URLs", () => {
    const violation = violations(makeEmail("Visit https://example.com today."))
      .find((item) => item.rule === "contact_details");
    assert.equal(violation.severity, "block");
  });

  test("blocks bare domains with a known TLD", () => {
    const violation = violations(makeEmail("Visit example.com today."))
      .find((item) => item.rule === "contact_details");
    assert.equal(violation.severity, "block");
  });

  test("blocks email addresses", () => {
    const violation = violations(makeEmail("Contact jane@example.com today."))
      .find((item) => item.rule === "contact_details");
    assert.equal(violation.severity, "block");
  });

  test("blocks phone numbers", () => {
    const violation = violations(makeEmail("Call +1 (212) 555-0199 today."))
      .find((item) => item.rule === "contact_details");
    assert.equal(violation.severity, "block");
  });

  test("does not treat ordinary years or decimals as phone numbers", () => {
    for (const sentence of [
      "Since 2023-2024 they grew.",
      "Top 3 (2024) operator.",
      "Ratios 1.5 2.5 hold.",
    ]) {
      assert(!rules(makeEmail(sentence)).includes("contact_details"));
    }
  });

  test("blocks common phone number formats", () => {
    for (const sentence of ["Call +1 (555) 123-4567.", "Call 555-123-4567."]) {
      assert(rules(makeEmail(sentence)).includes("contact_details"));
    }
  });

  test("does not treat policy-aware as a domain", () => {
    assert(!rules(makeEmail("We provide policy-aware replies.")).includes("contact_details"));
  });

  test("does not treat U.S. as a domain", () => {
    assert(!rules(makeEmail("U.S. requirements shape the work.")).includes("contact_details"));
  });

  test("supports a region through helper facts", () => {
    assert(!rules(makeEmail("Our United States teams need help."), {
      helper: { facts: { regions: ["US"] } },
    }).includes("unsupported_region"));
  });

  test("supports equivalent region spellings from any input", () => {
    assert(!rules(makeEmail("European teams and EU operators."), {
      description: "Our Europe operation",
    }).includes("unsupported_region"));
    assert(!rules(makeEmail("US teams operate here."), {
      description: "USA and United States operations",
    }).includes("unsupported_region"));
  });

  test("short region codes are case sensitive", () => {
    assert(!rules(makeEmail("They support us."), {
      description: "US operations",
    }).includes("unsupported_region"));
    assert(rules(makeEmail("US teams operate here."), {
      description: "gaming company",
    }).includes("unsupported_region"));
    assert(rules(makeEmail("US teams operate here."), {
      description: "us operations",
    }).includes("unsupported_region"));
  });

  test("detects punctuated U.S. and U.K. without a doubled period", () => {
    const result = checkFacts(makeEmail("U.S. and U.K. teams need support."), {
      description: "gaming company",
    }).filter((item) => item.rule === "unsupported_region");
    assert.deepEqual(result.map((item) => item.message), [
      "Region not supported by the inputs: U.S.",
      "Region not supported by the inputs: U.K.",
    ]);
  });

  test("ignores empty sentences when checking fact locations", () => {
    const matches = checkFacts({
      greeting: "",
      paragraphs: [{ sentences: ["", "  ", "We have 36 agents."] }],
      signoff: "",
    }, { description: "support team" });
    const number = matches.find((item) => item.rule === "unsupported_number");
    assert.deepEqual([number.paragraph, number.sentence], [1, 1]);
  });

  test("supports crypto through helper facts", () => {
    assert(!rules(makeEmail("Crypto teams need support."), {
      helper: { facts: { crypto: true } },
    }).includes("unsupported_crypto"));
  });

  test("skips region warnings when context is empty", () => {
    assert(!rules(
      makeEmail("United States teams need support."),
      {},
    ).includes("unsupported_region"));
  });

  test("skips crypto warnings when context is empty", () => {
    assert(!rules(
      makeEmail("Crypto teams need support."),
      {},
    ).includes("unsupported_crypto"));
  });

  test("warns about unsupported regions when context exists", () => {
    const matches = violations(
      makeEmail("United States teams need support."),
      { description: "gaming company" },
    );
    const violation = matches.find((item) => item.rule === "unsupported_region");
    assert.equal(violation.severity, "warn");
  });

  test("warns about unsupported crypto when context exists", () => {
    const matches = violations(
      makeEmail("Crypto teams need support."),
      { description: "gaming company" },
    );
    const violation = matches.find((item) => item.rule === "unsupported_crypto");
    assert.equal(violation.severity, "warn");
  });

  for (const phrase of [
    "I hope this email finds you well", "I came across", "leverage", "seamless",
    "robust", "streamline", "cutting-edge", "in today's fast-paced",
    "game-changing", "amazing",
  ]) {
    test(`warns about AI-tell phrase: ${phrase}`, () => {
      const violation = violations(makeEmail(`We offer ${phrase} support.`))
        .find((item) => item.rule === "ai_tell");
      assert.equal(violation.severity, "warn");
    });
  }
});
