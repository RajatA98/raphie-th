import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { buildConditioning, confidenceTier } from "../src/conditioning.js";
import { fetchCompanyAnalysis } from "../src/helper/client.js";

delete process.env.HELPER_FIXTURE;

const result = fields => ({ status: "ok", fields, attempts: 1 });
const knownTypes = [
  "operator", "payments", "b2b", "supplier", "platform", "affiliate",
  "risk", "fraud", "data", "compliance",
];
const forbiddenLowLabels = [
  "operator", "payments", "affiliate", "supplier", "platform",
  "igaming", "betting", "crypto", "wallet",
].join("|");
const supportMotions = ["high_volume", "mixed"];
const kycLevels = ["high", "medium", "low"];
const verticals = ["igaming", "other", undefined];

describe("conditioning", () => {
  test("uses the specified confidence boundaries", () => {
    assert.equal(confidenceTier(0.49), "low");
    assert.equal(confidenceTier(0.5), "medium");
    assert.equal(confidenceTier(0.79), "medium");
    assert.equal(confidenceTier(0.8), "high");
  });

  test("states high-confidence facts and exposes their allowed facts", async () => {
    const fields = (await fetchCompanyAnalysis("Northstar", { fixture: "high" })).fields;
    const output = buildConditioning(result(fields));

    assert.match(output.text, /They are an operator in the iGaming space\./);
    assert.match(output.text, /Regions: US\./);
    const facts = output.text.split("\n").filter(line => /^- /.test(line));
    assert.ok(facts.every(line => !/\b(may|likely)\b/.test(line)));
    assert.deepEqual(output.facts, { regions: ["US"], crypto: false });
  });

  test("hedges medium facts and never names a region", async () => {
    const fields = (await fetchCompanyAnalysis("Northstar", { fixture: "medium" })).fields;
    const output = buildConditioning(result(fields));
    const factLines = output.text.split("\n")
      .filter(line => /^- (They|Support|KYC|Crypto)/.test(line));

    assert.ok(factLines.length > 0);
    assert.ok(factLines.every(line => /\b(may|likely)\b/.test(line)));
    assert.doesNotMatch(output.text, /\b(US|EU)\b/);
    assert.deepEqual(output.facts, { regions: [], crypto: true });
  });

  test("uses label-free low-tier angles for every known company type", () => {
    for (const companyType of knownTypes) {
      const output = buildConditioning(result({
        confidence: 0.15,
        companyType,
        operatingRegions: ["US", "EU", "UK", "Canada", "Australia"],
      }));

      assert.equal(output.tier, "low");
      assert.doesNotMatch(output.text, new RegExp(forbiddenLowLabels, "i"), companyType);
      assert.doesNotMatch(output.text, /\b(US|EU|UK|Canada|Australia)\b/);
      assert.match(output.text, /Support topics to consider leading with/);
    }
  });

  test("never reveals iGaming terms in low-tier angles across all field combinations", () => {
    for (const companyType of knownTypes) {
      for (const supportMotion of supportMotions) {
        for (const kycAmlIntensity of kycLevels) {
          for (const isCryptoRelated of [true, false]) {
            for (const vertical of verticals) {
              const output = buildConditioning(result({
                confidence: 0.15,
                companyType,
                supportMotion,
                kycAmlIntensity,
                isCryptoRelated,
                vertical,
              }));

              assert.doesNotMatch(output.text, /\b(player|promo|betting)\b/i);
            }
          }
        }
      }
    }
  });

  test("omits prototype keys for every field and tier", () => {
    const fieldNames = ["companyType", "supportMotion", "kycAmlIntensity", "vertical"];
    const prototypeKeys = ["__proto__", "constructor", "toString"];

    for (const confidence of [0.9, 0.65, 0.15]) {
      for (const fieldName of fieldNames) {
        for (const value of prototypeKeys) {
          const output = buildConditioning(result({ confidence, [fieldName]: value }));

          assert.doesNotMatch(output.text, /undefined/i, `${fieldName}: ${value}`);
          assert.equal(
            output.text,
            "No research hints are available, so rely on the user's description. "
              + "If anything here conflicts with the user's description, follow the description.",
          );
        }
      }
    }
  });

  test("keeps non-iGaming verticals out of angle wording", () => {
    for (const confidence of [0.9, 0.65, 0.15]) {
      const output = buildConditioning(result({
        confidence,
        companyType: "operator",
        supportMotion: "high_volume",
        vertical: "finance",
      }));

      assert.match(output.text, /customer questions/i);
      assert.doesNotMatch(output.text, /player|promo eligibility/i);
      assert.match(
        output.text,
        /The description leads\. Use only the industry terms found in the user's description\./,
      );
    }
  });

  test("uses the description-only fallback for unavailable research", () => {
    const output = buildConditioning(null);

    assert.equal(output.tier, "none");
    assert.equal(
      output.text,
      "No research hints are available, so rely on the user's description. "
        + "If anything here conflicts with the user's description, follow the description.",
    );
    assert.deepEqual(output.facts, { regions: [], crypto: false });
  });

  test("uses the research fallback for low confidence without usable hints", () => {
    const output = buildConditioning(result({ confidence: 0.15 }));

    assert.equal(output.tier, "low");
    assert.equal(
      output.text,
      "No research hints are available, so rely on the user's description. "
        + "If anything here conflicts with the user's description, follow the description.",
    );
    assert.deepEqual(output.facts, { regions: [], crypto: false });
  });

  test("uses the exact empty-research text at every tier without a usable hint", () => {
    const expected = "No research hints are available, so rely on the user's description. "
      + "If anything here conflicts with the user's description, follow the description.";

    for (const confidence of [0.9, 0.65, 0.15]) {
      for (const fields of [{ confidence }, { confidence, vertical: "other" }]) {
        const output = buildConditioning(result(fields));

        const expectedTier = confidence >= 0.8
          ? "high"
          : confidence >= 0.5
            ? "medium"
            : "low";
        assert.equal(output.tier, expectedTier);
        assert.equal(output.text, expected);
      }
    }
  });

  test("includes description precedence at all four tiers", () => {
    const outputs = [
      buildConditioning(null),
      ...[0.9, 0.65, 0.15].map(confidence => buildConditioning(result({ confidence }))),
    ];

    for (const output of outputs) {
      assert.match(
        output.text,
        /If anything here conflicts with the user's description, follow the description\./,
      );
    }
  });

  test("omits missing and unknown fields at medium and low confidence", () => {
    for (const confidence of [0.65, 0.15]) {
      const output = buildConditioning(result({ confidence }));

      assert.doesNotMatch(output.text, /\b(undefined|null)\b/);
      assert.doesNotMatch(output.text, /high volume|operator|payments|igaming/i);
    }
  });

  test("omits unknown company type tokens at every tier", () => {
    for (const confidence of [0.9, 0.65, 0.15]) {
      const output = buildConditioning(result({ confidence, companyType: "unknown_token" }));

      assert.doesNotMatch(output.text, /unknown token/i);
    }
  });

  test("states supported fact lines plainly at high confidence", () => {
    const output = buildConditioning(result({
      confidence: 0.9,
      companyType: "operator",
      vertical: "igaming",
      supportMotion: "high_volume",
      kycAmlIntensity: "high",
      isCryptoRelated: true,
      operatingRegions: ["US"],
    }));

    for (const line of output.text.split("\n").filter(line => /^They /.test(line))) {
      assert.doesNotMatch(line, /\b(may|likely)\b/);
    }
  });

  test("hedges all supported medium facts and excludes regions", () => {
    const output = buildConditioning(result({
      confidence: 0.65,
      companyType: "operator",
      vertical: "igaming",
      supportMotion: "mixed",
      kycAmlIntensity: "high",
      isCryptoRelated: true,
      operatingRegions: ["US"],
    }));

    for (const line of output.text.split("\n").filter(line => /^(They|Their)/.test(line))) {
      assert.match(line, /\b(may|likely)\b/);
    }
    assert.doesNotMatch(output.text, /\bUS\b/);
  });

  test("limits conditioning style for every known company type and tier", () => {
    const none = buildConditioning(null);
    assert.doesNotMatch(none.text, /—|!/);
    for (const line of none.text.split("\n")) {
      assert.ok(line.trim().split(/\s+/).length <= 25, line);
    }

    for (const confidence of [0.9, 0.65, 0.15]) {
      for (const companyType of knownTypes) {
        const output = buildConditioning(result({
          confidence,
          companyType,
          vertical: "igaming",
          supportMotion: "mixed",
          kycAmlIntensity: "high",
          isCryptoRelated: true,
          operatingRegions: ["US"],
        }));

        assert.doesNotMatch(output.text, /—|!/);
        for (const line of output.text.split("\n")) {
          assert.ok(line.trim().split(/\s+/).length <= 25, line);
        }
      }
    }
  });

  test("uses a different first word on every consecutive line for every tier", () => {
    const outputs = [
      buildConditioning(null),
      ...[0.9, 0.65, 0.15].map(confidence => buildConditioning(result({
        confidence,
        companyType: "operator",
        vertical: "igaming",
        supportMotion: "mixed",
        kycAmlIntensity: "high",
        isCryptoRelated: true,
        operatingRegions: ["US"],
      }))),
    ];

    for (const output of outputs) {
      const firstWords = output.text.split("\n").map(line =>
        line.replace(/^[- ]+/, "").trim().split(/\s+/)[0].toLowerCase(),
      );

      for (let index = 1; index < firstWords.length; index += 1) {
        assert.notEqual(firstWords[index], firstWords[index - 1], output.text);
      }
    }
  });
});
