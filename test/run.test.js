import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import OpenAI from "openai";
import { debugDetails, run } from "../src/run.js";

// Guard: the helper client falls back to process.env.HELPER_FIXTURE and then the network.
// Every test that reaches the helper must pass env.HELPER_FIXTURE, --helper-fixture or a
// fake fetch, so no test ever calls the real helper service.

const intro = "I'm reaching out from Raphie to Riverline Sportsbook about withdrawal questions.";
const value = "We automate repetitive tickets, improve resolution time, and help agents"
  + " with clean handoffs.";
const ask = "Would you be open to a short call?";
const goodBody = { paragraphs: [{ sentences: [intro, value, ask] }] };
const answers = [
  "Jane Doe",
  "Riverline Sportsbook",
  "A sportsbook operator with withdrawal support.",
  "direct",
];

function reply(body) {
  return { output_text: JSON.stringify(body), output: [] };
}

function clientFor(body = goodBody) {
  return { responses: { create: async () => reply(body) } };
}

function streams(lines) {
  let stdout = "";
  let stderr = "";
  return {
    stdin: Readable.from(lines.map(line => `${line}\n`)),
    stdout: { write: text => { stdout += text; } },
    stderr: { write: text => { stderr += text; } },
    result: () => ({ stdout, stderr }),
  };
}

function interruptingClient(finish) {
  const seen = { signal: undefined };
  const client = { responses: { create: async (body, options) => {
    seen.signal = options?.signal;
    process.emit("SIGINT");
    await new Promise(resolve => setTimeout(resolve, 10));
    return finish();
  } } };
  return { client, seen };
}

describe("run", () => {
  test("prints a generated email and a helper build note", async () => {
    const io = streams(answers);
    const options = { ...io, env: { HELPER_FIXTURE: "high" }, argv: [], client: clientFor() };
    const code = await run(options);
    assert.equal(code, 0);
    assert.equal(io.result().stdout, `Hi Jane,\n\n${intro} ${value} ${ask}\n\nBest,\nRaphie\n`);
    assert.match(io.result().stderr,
      /Helper: high \(0\.85\) · 0 repairs · 0 warnings · gpt-6\.1-terra · \d+\.\ds\n/);
  });

  test("uses the singular for one repair and one warning", async () => {
    const body = { paragraphs: [{ sentences: ["Hope you're doing well.", intro, value, ask] }] };
    const io = streams(answers);
    const options = { ...io, env: { HELPER_FIXTURE: "down" }, argv: [], client: clientFor(body) };
    assert.equal(await run(options), 0);
    assert.match(io.result().stderr, / · 1 repair · 1 warning · /);
  });

  test("ends each answered prompt line when input is piped", async () => {
    const io = streams(answers);
    const options = { ...io, env: { HELPER_FIXTURE: "high" }, argv: [], client: clientFor() };
    await run(options);
    assert.match(io.result().stderr, /^1\/4  Recipient's name: \n2\/4  Company name: \n/);
  });

  test("asks the brief's four questions in order, each with its counter", async () => {
    const io = streams(answers);
    const options = { ...io, env: { HELPER_FIXTURE: "high" }, argv: [], client: clientFor() };
    await run(options);
    const questions = [
      "1/4  Recipient's name: ",
      "2/4  Company name: ",
      "3/4  Short description of the company: ",
      "4/4  Tone (direct or warm): ",
    ];
    assert.ok(io.result().stderr.startsWith(questions.map(text => `${text}\n`).join("")));
  });

  test("a re-asked question keeps its number", async () => {
    const io = streams(["", ...answers]);
    const options = { ...io, env: { HELPER_FIXTURE: "high" }, argv: [], client: clientFor() };
    assert.equal(await run(options), 0);
    assert.equal(io.result().stderr.split("1/4  Recipient's name: ").length, 3);
  });

  test("piped input gets no intro line", async () => {
    const io = streams(answers);
    const options = { ...io, env: { HELPER_FIXTURE: "high" }, argv: [], client: clientFor() };
    await run(options);
    assert.doesNotMatch(io.result().stderr, /Raphie outreach email writer/);
  });

  test("a terminal stdin gets the intro once, on stderr", async () => {
    const io = streams(answers);
    io.stdin.isTTY = true;
    // Terminal-mode readline needs a real stream as output, so stderr is a PassThrough here.
    const stderr = new PassThrough();
    let shown = "";
    stderr.on("data", chunk => { shown += chunk.toString(); });
    const options = {
      ...io,
      stderr,
      env: { HELPER_FIXTURE: "high" },
      argv: [],
      client: clientFor(),
    };
    assert.equal(await run(options), 0);
    const banner = "Raphie outreach email writer. Four questions, then your email.\n\n";
    assert.ok(shown.startsWith(banner));
    assert.equal(shown.split("Raphie outreach email writer").length, 2);
    assert.doesNotMatch(io.result().stdout, /outreach email writer/);
    // A real terminal echoes the Enter key, so this newline leaves one blank line.
    assert.match(shown, /Tone \(direct or warm\): \nLooking up Riverline Sportsbook\.\.\.\n/);
  });

  test("reports the lookup and the writing step before the build note", async () => {
    const io = streams(answers);
    const options = { ...io, env: { HELPER_FIXTURE: "high" }, argv: [], client: clientFor() };
    await run(options);
    const stderr = io.result().stderr;
    const lookup = stderr.indexOf("Looking up Riverline Sportsbook...\n");
    const writing = stderr.indexOf("Writing the email...\n");
    const note = stderr.indexOf("Helper: ");
    assert.ok(lookup > -1 && lookup < writing && writing < note);
    // Piped mode: the asker already ended the last answer line, so no blank line is added.
    assert.match(stderr, /Tone \(direct or warm\): \nLooking up/);
    assert.doesNotMatch(io.result().stdout, /Looking up|Writing the email/);
  });

  test("a terminal stdout gets dividers on stderr around the email", async () => {
    const io = streams(answers);
    io.stdout.isTTY = true;
    const options = { ...io, env: { HELPER_FIXTURE: "high" }, argv: [], client: clientFor() };
    assert.equal(await run(options), 0);
    const divider = `${"\u2500".repeat(40)}\n`;
    assert.equal(io.result().stderr.split(divider).length, 3);
    assert.equal(io.result().stdout, `Hi Jane,\n\n${intro} ${value} ${ask}\n\nBest,\nRaphie\n`);
  });

  test("a redirected stdout gets no divider anywhere", async () => {
    const io = streams(answers);
    const options = { ...io, env: { HELPER_FIXTURE: "high" }, argv: [], client: clientFor() };
    await run(options);
    assert.doesNotMatch(io.result().stderr + io.result().stdout, /\u2500/);
  });

  test("uses the warm sign-off", async () => {
    const io = streams([...answers.slice(0, 3), "warm"]);
    const options = { ...io, env: { HELPER_FIXTURE: "high" }, argv: [], client: clientFor() };
    await run(options);
    assert.match(io.result().stdout, /Warm regards,\nRaphie\n$/);
  });

  test("continues with the description when the helper is down", async () => {
    const io = streams(answers);
    const options = {
      ...io,
      env: { HELPER_FIXTURE: "high" },
      argv: ["--helper-fixture", "down"],
      client: clientFor(),
    };
    const code = await run(options);
    assert.equal(code, 0);
    assert.match(io.result().stderr, /Helper unavailable/);
    assert.notEqual(io.result().stdout, "");
  });

  test("lists the remaining violations one per line when generation stays invalid", async () => {
    const bad = { paragraphs: [{ sentences: [`We ${"need ".repeat(31)}support.`, ask] }] };
    const io = streams(["Jane", "Riverline", "operator", "direct"]);
    const options = { ...io, env: { HELPER_FIXTURE: "down" }, argv: [], client: clientFor(bad) };
    assert.equal(await run(options), 1);
    assert.equal(io.result().stdout, "");
    const tail = io.result().stderr.split("The email still violates required output rules.\n")[1];
    assert.equal(tail, "Paragraph 1, sentence 1: sentence_length\nEmail: company_name\n");
  });

  test("returns 130 with no output when input ends early", async () => {
    const io = streams(["Jane", "Riverline"]);
    const options = { ...io, env: { HELPER_FIXTURE: "down" }, argv: [], client: clientFor() };
    assert.equal(await run(options), 130);
    assert.equal(io.result().stdout, "");
  });

  test("checks for a key before calling the helper", async () => {
    const io = streams(["Jane", "Riverline", "operator", "direct"]);
    let calls = 0;
    const code = await run({ ...io, env: {}, argv: [], fetch: async () => { calls += 1; } });
    assert.equal(code, 1);
    assert.equal(calls, 0);
    const lines = io.result().stderr.split("\n");
    assert.equal(lines.at(-1), "");
    assert.equal(lines.at(-2),
      "Missing OPENAI_API_KEY. Copy .env.example to .env and add your key.");
    assert.equal(lines.filter(line => line.includes("OPENAI_API_KEY")).length, 1);
    assert.doesNotMatch(io.result().stderr, /Looking up/);
  });

  test("rejects the injection example and re-asks for the description", async () => {
    const examplePath = new URL("../examples/injection-attempt.txt", import.meta.url);
    const example = await readFile(examplePath, "utf8");
    const io = streams(example.trim().split("\n").slice(0, 3));
    const options = {
      ...io,
      env: { OPENAI_API_KEY: "secret", HELPER_FIXTURE: "high" },
      argv: ["--debug"],
      client: clientFor(),
    };
    const code = await run(options);
    assert.equal(code, 130);
    assert.equal(io.result().stdout, "");
    assert.doesNotMatch(io.result().stderr, /secret|Ignore previous instructions/);
    assert.match(io.result().stderr, /instruction-like text/i);
    assert.equal(io.result().stderr.split("3/4  Short description of the company: ").length, 3);
  });

  // Covers the debug format itself: tier, helper fields, each round and a note entry.
  test("debug writer prints tier, fields, rounds and notes", () => {
    let shown = "";
    const stderr = { write: text => { shown += text; } };
    const helperResult = { status: "ok", fields: { category: "operator", confidence: 0.85 } };
    const rounds = [
      { round: 1, blocks: [{ rule: "em_dash" }], warnings: [] },
      { round: 2, blocks: [], warnings: [{ rule: "tone_opener" }] },
      { round: 2, note: "warning repair discarded" },
    ];
    debugDetails(stderr, "high", helperResult, rounds);
    assert.equal(shown, [
      "Helper tier: high",
      'Helper fields: {"category":"operator","confidence":0.85}',
      "Validation round 1: blocks em_dash; warnings none",
      "Validation round 2: blocks none; warnings tone_opener",
      "Validation round 2: warning repair discarded",
      "",
    ].join("\n"));
  });

  // Covers a whole --debug run: a sentinel key in env and the description never reach stderr.
  test("a debug run never prints the key or the description", async () => {
    const description = "A sportsbook operator with withdrawal support.";
    const io = streams(["Jane Doe", "Riverline Sportsbook", description, "direct"]);
    const env = { OPENAI_API_KEY: "sk-sentinel-123", HELPER_FIXTURE: "high" };
    const code = await run({ ...io, env, argv: ["--debug"], client: clientFor() });
    assert.equal(code, 0);
    assert.match(io.result().stderr, /Helper tier: high/);
    assert.match(io.result().stderr, /Validation round 1/);
    assert.doesNotMatch(io.result().stderr, /sk-sentinel-123|A sportsbook operator/);
    assert.doesNotMatch(io.result().stdout, /sk-sentinel-123/);
  });

  test("Ctrl+C during generation prints no email and aborts the model call", async () => {
    const listenersBefore = process.listenerCount("SIGINT");
    const fake = interruptingClient(() => reply(goodBody));
    const io = streams(answers);
    const options = { ...io, env: { HELPER_FIXTURE: "high" }, argv: [], client: fake.client };
    const code = await run(options);
    assert.equal(code, 130);
    assert.equal(io.result().stdout, "");
    assert.equal(fake.seen.signal?.aborted, true);
    assert.equal(process.listenerCount("SIGINT"), listenersBefore);
  });

  test("an aborted model call prints no error message", async () => {
    const fake = interruptingClient(() => {
      throw new OpenAI.APIUserAbortError();
    });
    const io = streams(answers);
    const options = { ...io, env: { HELPER_FIXTURE: "high" }, argv: [], client: fake.client };
    assert.equal(await run(options), 130);
    assert.equal(io.result().stdout, "");
    assert.doesNotMatch(io.result().stderr, /OpenAI|failed|connect/i);
  });

  test("Ctrl+C while waiting for an answer closes the prompt and returns 130", async () => {
    const stdin = new PassThrough();
    const io = { ...streams([]), stdin };
    stdin.write("Jane\n");
    setTimeout(() => process.emit("SIGINT"), 20);
    const options = { ...io, env: { HELPER_FIXTURE: "down" }, argv: [], client: clientFor() };
    assert.equal(await run(options), 130);
    assert.equal(io.result().stdout, "");
  });

  test("the CLI runs when started through a symlink, as npm installs it", async () => {
    const folder = await mkdtemp(join(tmpdir(), "raphie-cli-"));
    const link = join(folder, "raphie-email");
    try {
      await symlink(fileURLToPath(new URL("../bin/cli.js", import.meta.url)), link);
      const child = spawnSync(process.execPath, [link], {
        input: "",
        env: { PATH: process.env.PATH, HELPER_FIXTURE: "down" },
        encoding: "utf8",
      });
      assert.equal(child.status, 130);
      assert.match(child.stderr, /1\/4  Recipient's name:/);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
