import { describe, test } from "node:test";
import assert from "node:assert/strict";
import OpenAI from "openai";
import { generateEmail } from "../src/generate.js";

const context = {
  recipientName: "Jane Doe",
  companyName: "Riverline Sportsbook",
  description: "A sportsbook operator with withdrawal and KYC support needs.",
  tone: "direct",
  helper: { tier: "none", text: "", facts: { regions: [], crypto: false } },
};
const intro = "I'm reaching out from Raphie to Riverline Sportsbook about withdrawal questions.";
const value = "We automate repetitive tickets, improve resolution time, and help agents"
  + " with clean handoffs.";
const ask = "Would you be open to a short call?";
const cleanDraft = { paragraphs: [{ sentences: [intro, value, ask] }] };
const longSentence = `Our ${"queue ".repeat(31)}grows.`;
const response = draft => ({ output_text: JSON.stringify(draft), output: [] });

// Each call returns the next queued item; the last item repeats forever.
function fakeClient(items) {
  const calls = [];
  const options = [];
  return {
    calls,
    options,
    client: { responses: { create: async (request, requestOptions) => {
      calls.push(request);
      options.push(requestOptions);
      const item = items[Math.min(calls.length - 1, items.length - 1)];
      if (item instanceof Error) throw item;
      return item;
    } } },
  };
}

function apiError(status) {
  return OpenAI.APIError.generate(status, {}, "failed", new Headers());
}

describe("generateEmail", () => {
  test("creates a compliant email with the required structured request", async () => {
    const fake = fakeClient([response(cleanDraft)]);
    const result = await generateEmail(context, { client: fake.client });
    assert.equal(result.ok, true);
    assert.equal(result.repairs, 0);
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.calls[0].model, "gpt-6.1-terra");
    assert.equal(fake.calls[0].reasoning.effort, "low");
    assert.equal(fake.calls[0].text.format.type, "json_schema");
    assert.equal(fake.calls[0].text.format.strict, true);
    assert.equal(Object.hasOwn(fake.calls[0], "temperature"), false);
  });

  test("passes the abort signal to every model call", async () => {
    const controller = new AbortController();
    const fake = fakeClient([response(cleanDraft)]);
    await generateEmail(context, { client: fake.client, signal: controller.signal });
    assert.equal(fake.options[0].signal, controller.signal);
  });

  test("repairs a long sentence and an em dash in one round when the second draft is clean",
    async () => {
      const bad = { paragraphs: [{ sentences: [
        "Riverline Sportsbook has a busy queue — withdrawals pile up.",
        longSentence,
        ask,
      ] }] };
      const fake = fakeClient([response(bad), response(cleanDraft)]);
      const result = await generateEmail(context, { client: fake.client });
      assert.equal(result.ok, true);
      assert.equal(result.repairs, 1);
      assert.equal(fake.calls.length, 2);
      assert.match(fake.calls[1].input, /Paragraph 1, sentence 1: em_dash/);
      assert.match(fake.calls[1].input, /Paragraph 1, sentence 2: sentence_length/);
    });

  test("repair input numbers sentences the same way the violations do", async () => {
    const bad = { paragraphs: [{ sentences: ["", intro, longSentence, ask] }] };
    const fake = fakeClient([response(bad), response(cleanDraft)]);
    await generateEmail(context, { client: fake.client });
    const lines = fake.calls[1].input.split("\n");
    assert.ok(lines.includes(`Paragraph 1, sentence 2: ${longSentence}`));
    assert.ok(lines.some(line => line.startsWith("Paragraph 1, sentence 2: sentence_length")));
  });

  test("drops empty sentences and paragraphs from the printed email", async () => {
    const draft = { paragraphs: [{ sentences: [intro, "", value] }, {}, { sentences: [ask] }] };
    const result = await generateEmail(context, { client: fakeClient([response(draft)]).client });
    assert.equal(result.ok, true);
    assert.doesNotMatch(result.text, / {2}|\n\n\n/u);
    assert.equal(result.email.paragraphs.length, 2);
  });

  test("returns no email after two unsuccessful repairs", async () => {
    const bad = { paragraphs: [{ sentences: [longSentence, ask] }] };
    const fake = fakeClient([response(bad)]);
    const result = await generateEmail(context, { client: fake.client });
    assert.equal(result.ok, false);
    assert.equal(fake.calls.length, 3);
    assert.equal(Object.hasOwn(result, "email"), false);
  });

  test("treats empty body content as a draft to repair", async () => {
    const fake = fakeClient([response({ paragraphs: [] }), response(cleanDraft)]);
    const result = await generateEmail(context, { client: fake.client });
    assert.equal(result.ok, true);
    assert.equal(result.repairs, 1);
  });

  test("does not ask the model to fix a block in the code-written greeting", async () => {
    const fake = fakeClient([response(cleanDraft)]);
    const named = { ...context, recipientName: "Jane!! Doe" };
    const result = await generateEmail(named, { client: fake.client });
    assert.equal(fake.calls.length, 1);
    assert.equal(result.ok, true);
    assert.ok((result.text.match(/!/gu) ?? []).length <= 1);
  });

  test("counts a repair request even when the SDK call throws", async () => {
    const bad = { paragraphs: [{ sentences: [longSentence, ask] }] };
    const fake = fakeClient([response(bad), apiError(401)]);
    const result = await generateEmail(context, { client: fake.client });
    assert.equal(result.ok, false);
    assert.equal(result.repairs, 1);
  });

  test("mechanically fixes repeated dash violations after two repairs", async () => {
    const bad = { paragraphs: [{ sentences: [
      "Riverline Sportsbook has a support queue — Raphie handles repeat tickets.",
      "We improve resolution speed and help agents.",
      ask,
    ] }] };
    const fake = fakeClient([response(bad)]);
    const result = await generateEmail(context, { client: fake.client });
    assert.equal(result.ok, true);
    assert.equal(result.repairs, 2);
    assert.doesNotMatch(result.text, /—/);
  });

  test("numbers every validation round once, in order", async () => {
    const bad = { paragraphs: [{ sentences: [
      "Hope you're doing well.",
      "Riverline Sportsbook has a support queue — Raphie handles repeat tickets.",
      "We automate tickets, improve resolution speed, and help agents.",
      ask,
    ] }] };
    const progress = [];
    const fake = fakeClient([response(bad)]);
    const result = await generateEmail(context, {
      client: fake.client,
      onProgress: entry => progress.push(entry),
    });
    const rounds = progress.filter(entry => entry.blocks).map(entry => entry.round);
    assert.equal(result.ok, true);
    assert.equal(result.repairs, 3);
    assert.deepEqual(rounds, [1, 2, 3, 4, 5]);
  });

  test("tries one warning repair and discards a draft with more warnings", async () => {
    const original = { paragraphs: [{ sentences: [
      "Hope you're doing well.",
      "Riverline Sportsbook has withdrawal support questions.",
      "We automate repetitive tickets, improve resolution time, and help agents.",
      ask,
    ] }] };
    const worse = { paragraphs: [{ sentences: [
      "Hope you're doing well.",
      "Riverline Sportsbook has withdrawal support questions.",
      "We can help with your support operation.",
      ask,
    ] }] };
    const progress = [];
    const fake = fakeClient([response(original), response(worse)]);
    const result = await generateEmail(context, {
      client: fake.client,
      onProgress: entry => progress.push(entry),
    });
    assert.equal(result.ok, true);
    assert.equal(result.repairs, 1);
    assert.equal(fake.calls.length, 2);
    assert.match(result.text, /Hope you're doing well/);
    assert.equal(result.warnings.length, 1);
    assert.deepEqual(progress.at(-1), { round: 2, note: "warning repair discarded" });
  });

  test("keeps the valid draft and reports it when the warning repair call fails", async () => {
    const sentences = ["Hope you're doing well.", intro, value, ask];
    const original = { paragraphs: [{ sentences }] };
    const progress = [];
    const fake = fakeClient([response(original), apiError(429)]);
    const result = await generateEmail(context, {
      client: fake.client,
      onProgress: entry => progress.push(entry),
    });
    assert.equal(result.ok, true);
    assert.equal(result.repairs, 1);
    assert.match(result.text, /Hope you're doing well/);
    assert.equal(progress.at(-1).round, 1);
    assert.match(progress.at(-1).note, /^warning repair discarded: .*rate limit/);
  });

  test("uses output checks to reject links and repeated exclamation marks", async () => {
    const injected = { paragraphs: [{ sentences: [
      "Riverline Sportsbook has withdrawal questions! Visit https://example.com!!!",
      "We automate tickets, improve resolution speed, and help agents.",
      ask,
    ] }] };
    const fake = fakeClient([response(injected)]);
    const result = await generateEmail(context, { client: fake.client });
    assert.equal(result.ok, false);
    assert.equal(fake.calls.length, 3);
    assert.ok(result.blocks.some(block => block.rule === "contact_details"));
    assert.equal(Object.hasOwn(result, "email"), false);
  });

  test("handles incomplete responses, refusals, and invalid JSON", async () => {
    const cases = [
      { status: "incomplete", output_text: "{}", output: [] },
      { output_text: "", output: [{ content: [{ type: "refusal", refusal: "No." }] }] },
      { output_text: "not json", output: [] },
    ];
    for (const item of cases) {
      const result = await generateEmail(context, { client: fakeClient([item]).client });
      assert.equal(result.ok, false);
      assert.ok(result.error.length > 0);
    }
  });

  test("explains SDK errors with the real error classes", async () => {
    const cases = [
      [new OpenAI.APIConnectionTimeoutError(), /timed out/],
      [new OpenAI.APIConnectionError({}), /Could not connect/],
      [apiError(401), /API key/],
      [apiError(429), /rate limit/],
    ];
    for (const [error, message] of cases) {
      const result = await generateEmail(context, { client: fakeClient([error]).client });
      assert.equal(result.ok, false);
      assert.match(result.error, message);
    }
  });

  test("reports a malformed response as a shape problem, not a connection problem", async () => {
    const cases = [
      null,
      { output: "x" },
      { output: [{ content: "x" }] },
      { output_text: null, output: [] },
    ];
    for (const item of cases) {
      const result = await generateEmail(context, { client: fakeClient([item]).client });
      assert.equal(result.ok, false);
      assert.match(result.error, /invalid shape/);
      assert.doesNotMatch(result.error, /connect/i);
    }
  });
});
