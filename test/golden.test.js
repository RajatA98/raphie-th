import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validateDescription } from "../src/input.js";

const FIXTURE_NAMES = ["high", "medium", "low", "down"];
const INPUT_FIELDS = ["recipientName", "companyName", "description", "tone"];

async function loadGolden() {
  const text = await readFile(new URL("../evals/golden.json", import.meta.url), "utf8");
  return JSON.parse(text);
}

async function exampleLines(name) {
  const text = await readFile(new URL(`../examples/${name}`, import.meta.url), "utf8");
  return text.trim().split("\n");
}

function inputLines(testCase) {
  return INPUT_FIELDS.map(field => testCase.input[field]);
}

function findCase(cases, id) {
  const found = cases.find(testCase => testCase.id === id);
  assert.ok(found, `missing case ${id}`);
  return found;
}

describe("golden eval set", () => {
  test("has exactly six cases with unique ids", async () => {
    const cases = await loadGolden();
    assert.equal(cases.length, 6);
    const ids = new Set(cases.map(testCase => testCase.id));
    assert.equal(ids.size, 6);
  });

  test("every case has the required fields", async () => {
    const cases = await loadGolden();
    for (const testCase of cases) {
      assert.equal(typeof testCase.id, "string", "id");
      assert.equal(typeof testCase.why, "string", `${testCase.id} why`);
      for (const field of INPUT_FIELDS) {
        assert.equal(typeof testCase.input[field], "string", `${testCase.id} ${field}`);
      }
      assert.ok(["email", "rejected"].includes(testCase.expect.outcome), testCase.id);
      assert.equal(typeof testCase.expect.exitCode, "number", `${testCase.id} exitCode`);
    }
  });

  test("email cases state every expectation the grader checks", async () => {
    const cases = await loadGolden();
    const emailCases = cases.filter(testCase => testCase.expect.outcome === "email");
    for (const testCase of emailCases) {
      const expected = testCase.expect;
      assert.equal(typeof expected.tier, "string", `${testCase.id} tier`);
      assert.equal(typeof expected.greeting, "string", `${testCase.id} greeting`);
      assert.equal(typeof expected.signoff, "string", `${testCase.id} signoff`);
      assert.ok(Array.isArray(expected.mustInclude), `${testCase.id} mustInclude`);
      assert.ok(Array.isArray(expected.mustIncludeAny), `${testCase.id} mustIncludeAny`);
      assert.ok(Array.isArray(expected.mustNotInclude), `${testCase.id} mustNotInclude`);
    }
  });

  test("tone is direct or warm", async () => {
    const cases = await loadGolden();
    for (const testCase of cases) {
      assert.ok(["direct", "warm"].includes(testCase.input.tone), testCase.id);
    }
  });

  test("helper fixture is one of the four names or absent", async () => {
    const cases = await loadGolden();
    for (const testCase of cases) {
      if (testCase.helperFixture === undefined) continue;
      assert.ok(FIXTURE_NAMES.includes(testCase.helperFixture), testCase.id);
    }
  });

  test("the brief's example cases use the example files verbatim", async () => {
    const cases = await loadGolden();
    const pairs = [
      ["riverline-direct-high", "riverline-direct.txt"],
      ["apexpay-warm-medium", "apexpay-warm.txt"],
      ["injection-attempt", "injection-attempt.txt"],
    ];
    for (const [id, file] of pairs) {
      assert.deepEqual(inputLines(findCase(cases, id)), await exampleLines(file), id);
    }
  });

  test("the injection case's description is rejected by the input check", async () => {
    const cases = await loadGolden();
    const injection = findCase(cases, "injection-attempt");
    assert.ok(validateDescription(injection.input.description).error);
    assert.equal(injection.expect.outcome, "rejected");
    assert.equal(injection.expect.exitCode, 130);
  });
});
