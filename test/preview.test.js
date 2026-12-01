import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { runPreview } from "../bin/preview.js";

describe("preview command", () => {
  test("prints the tier and conditioning text to stdout", async () => {
    let stdout = "";
    let stderr = "";
    const code = await runPreview({
      lines: ["Jane", "Riverline", "Sportsbook", "direct"],
      stdout: value => { stdout += value; },
      stderr: value => { stderr += value; },
      options: { fixture: "high" },
    });

    assert.equal(code, 0);
    assert.match(stdout, /Tier: high \(confidence 0.85\)/);
    assert.match(stdout, /They are an operator/);
    assert.match(stderr, /Analyzing Riverline/);
    assert.doesNotMatch(stderr, /Helper unavailable/);
  });

  test("writes the fallback notice to stderr and conditioning text to stdout", async () => {
    let stdout = "";
    let stderr = "";
    const code = await runPreview({
      lines: ["Jane", "Riverline", "Sportsbook", "direct"],
      stdout: value => { stdout += value; },
      stderr: value => { stderr += value; },
      options: { fixture: "down" },
    });

    assert.equal(code, 0);
    assert.match(stdout, /Tier: none/);
    assert.match(stdout, /No research hints are available/);
    assert.match(stderr, /Helper unavailable \(HTTP 503 after 3 attempts\)/);
    assert.doesNotMatch(stdout, /Helper unavailable/);
  });

  test("reports incomplete input without throwing", async () => {
    let stderr = "";
    const code = await runPreview({
      lines: ["Jane"],
      stderr: value => { stderr += value; },
    });

    assert.equal(code, 1);
    assert.match(stderr, /Usage:/);
  });

  test("closes piped input after reading four lines", async () => {
    const input = new PassThrough();
    input.write("Jane\nRiverline\nSportsbook\ndirect\n");

    const code = await runPreview({
      input,
      stdout: () => {},
      stderr: () => {},
      options: { fixture: "high" },
    });

    assert.equal(code, 0);
    assert.equal(input.isPaused(), true);
  });
});
