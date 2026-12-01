import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { createAsker } from "../src/cli/ask.js";

describe("createAsker", () => {
  test("re-asks after invalid input and writes the reason", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let shown = "";
    output.on("data", chunk => { shown += chunk.toString(); });
    const asker = createAsker({ input, output });
    const answer = asker.ask("Name? ", value => value === "Jane"
      ? { ok: true, value }
      : { error: "Name is required." });
    input.write("\nJane\n");
    assert.equal(await answer, "Jane");
    // Piped input is not echoed, so the asker ends each answered line itself.
    assert.equal(shown, "Name? \nName is required.\nName? \n");
    asker.close();
  });

  test("returns null when input ends", async () => {
    const input = new PassThrough();
    const asker = createAsker({ input, output: new PassThrough() });
    input.end();
    assert.equal(await asker.ask("Name? ", () => ({ ok: true, value: "x" })), null);
    asker.close();
  });

  test("returns null when closed while waiting for an answer", async () => {
    const input = new PassThrough();
    const asker = createAsker({ input, output: new PassThrough() });
    const answer = asker.ask("Name? ", () => ({ ok: true, value: "x" }));
    asker.close();
    assert.equal(await answer, null);
  });
});
