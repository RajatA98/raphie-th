import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { runCheck } from "../bin/check.js";

describe("check command", () => {
  test("prints the all-clear output and exits with code zero", async () => {
    let output = "";
    const emailText = [
      "Hi Jane,",
      "",
      "Raphie automates repetitive tickets and speeds resolution, helping agents. ",
      "Would you take a call?",
      "",
      "Best,",
      "Raphie",
    ].join("\n");
    const code = await runCheck(["email.txt"], {
      write: (text) => { output += text; },
      read: async () => emailText,
    });
    assert.equal(code, 0);
    assert.equal(output, "All clear: 0 blocks, 0 warnings.\n");
  });

  test("formats block output with its location and exits with code one", async () => {
    let output = "";
    const code = await runCheck(["email.txt"], {
      write: (text) => { output += text; },
      read: async () => "Hi Jane,\n\nFurthermore, we help.\n\nBest,\nRaphie",
    });
    assert.equal(code, 1);
    assert.match(output, /BLOCK banned_opener \(paragraph 1, sentence 1\):/);
    assert.match(output, /Summary: \d+ blocks, \d+ warnings\./);
  });

  test("returns exit code two for a missing file argument", async () => {
    let output = "";
    const code = await runCheck([], { write: (text) => { output += text; } });
    assert.equal(code, 2);
    assert.equal(output, "Error: missing file.\n");
  });

  test("returns exit code two for an unreadable file", async () => {
    let output = "";
    const code = await runCheck(["missing.txt"], {
      write: (text) => { output += text; },
      read: async () => { throw new Error("not found"); },
    });
    assert.equal(code, 2);
    assert.equal(output, "Error: cannot read file missing.txt.\n");
  });

  test("passes context flags through to validation", async () => {
    let output = "";
    const emailText = [
      "Hi Jane,",
      "",
      "Raphie automates repetitive tickets and speeds resolution for Riverline ",
      "Sportsbook, helping agents. Would you take a call?",
      "",
      "Best,",
      "Raphie",
    ].join("\n");
    const code = await runCheck([
      "email.txt", "--company", "Riverline", "--description", "Sportsbook",
      "--tone", "direct", "--recipient", "Jane",
    ], {
      write: (text) => { output += text; },
      read: async () => emailText,
    });
    assert.equal(code, 0);
    assert.equal(output, "All clear: 0 blocks, 0 warnings.\n");
  });

  test("treats omitted context flags as empty context", async () => {
    let output = "";
    const code = await runCheck(["email.txt"], {
      write: (text) => { output += text; },
      read: async () => [
        "Hi Jane,",
        "",
        "Raphie automates repetitive tickets, speeds resolution, and helps agents in ",
        "the United States.",
        "Would you take a call?",
        "",
        "Best,",
        "Raphie",
      ].join("\n"),
    });

    assert.equal(code, 0);
    assert.equal(output, "All clear: 0 blocks, 0 warnings.\n");
  });

  test("empty file reports the call ask block normally", async () => {
    let output = "";
    const code = await runCheck(["empty.txt"], {
      write: (text) => { output += text; },
      read: async () => "",
    });
    assert.equal(code, 1);
    assert.match(output, /^BLOCK call_ask:/u);
    assert.match(output, /Summary: 1 blocks, \d+ warnings\./u);
  });

  test("rejects unsupported tone values with a one-line error and exit two", async () => {
    let output = "";
    const code = await runCheck(["email.txt", "--tone", "casual"], {
      write: (text) => { output += text; },
      read: async () => "Body.",
    });
    assert.equal(code, 2);
    assert.equal(output, "Error: tone must be direct or warm.\n");
  });

  test("reports non argument errors on one line", async () => {
    let output = "";
    const code = await runCheck(["email.txt"], {
      write: (text) => { output += text; },
      read: async () => { throw new Error("disk failed"); },
    });
    assert.equal(code, 2);
    assert.equal(output, "Error: cannot read file email.txt.\n");
  });
});
