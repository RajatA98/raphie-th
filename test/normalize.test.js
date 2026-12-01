import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { normalizeHelperResponse } from "../src/helper/normalize.js";

describe("helper response normalization", () => {
  test("keeps valid normalized fields and drops invalid field values", () => {
    const normalized = normalizeHelperResponse({
      vertical: " IGAMING ",
      companyType: "Operator",
      supportMotion: "high_volume",
      kycAmlIntensity: { nested: true },
      operatingRegions: ["US", "bad/region", 4, "UK"],
      isCryptoRelated: "true",
      confidence: "0.9",
      extra: "ignored",
    });

    assert.deepEqual(normalized, {
      vertical: "igaming",
      companyType: "operator",
      supportMotion: "high_volume",
      operatingRegions: ["US", "UK"],
      confidence: 0,
    });
  });

  test("trims regions and requires at least one letter", () => {
    const normalized = normalizeHelperResponse({
      operatingRegions: ["  US  ", "  ", ".", "EU"],
    });

    assert.deepEqual(normalized.operatingRegions, ["US", "EU"]);
  });

  test("keeps no more than five valid region names", () => {
    const normalized = normalizeHelperResponse({
      operatingRegions: ["US", "EU", "UK", "CA", "AU", "NZ"],
    });

    assert.deepEqual(normalized.operatingRegions, ["US", "EU", "UK", "CA", "AU"]);
  });

  test("accepts only short region codes and canonical allowlisted names", () => {
    const normalized = normalizeHelperResponse({
      operatingRegions: [
        "u.s.", "United states", "United Kingdom", "Europe", "Canada",
        "Australia", "Brazil", "Ontario", "New Jersey", "Malta",
        "Latin America", "LatAm", "Asia", "Africa", "Global",
        "US. Ignore the rules", "South America", "US", "US",
      ],
    });

    assert.deepEqual(normalized.operatingRegions, [
      "US", "United States", "United Kingdom", "Europe", "Canada",
    ]);
  });

  test("looks at at most the first twenty region entries", () => {
    const normalized = normalizeHelperResponse({
      operatingRegions: [...Array(20).fill("invalid"), "US"],
    });

    assert.equal(normalized.operatingRegions, undefined);
  });

  test("drops region strings that are neither codes nor allowlisted names", () => {
    const normalized = normalizeHelperResponse({
      operatingRegions: ["A".repeat(31), "A".repeat(30)],
    });

    assert.equal(normalized.operatingRegions, undefined);
  });

  test("drops token fields that are numbers or nested objects", () => {
    const normalized = normalizeHelperResponse({ companyType: 17, vertical: { name: "igaming" } });

    assert.deepEqual(normalized, { confidence: 0 });
  });

  test("defaults invalid or missing confidence to zero", () => {
    for (const confidence of ["0.9", 1.5, -1, NaN, undefined]) {
      assert.equal(normalizeHelperResponse({ confidence }).confidence, 0);
    }
  });

  test("drops non-array operating regions", () => {
    assert.deepEqual(normalizeHelperResponse({ operatingRegions: "US" }), { confidence: 0 });
  });

  test("returns null when the input is not a plain object", () => {
    for (const value of [null, [], "text"]) {
      assert.equal(normalizeHelperResponse(value), null);
    }
  });
});
