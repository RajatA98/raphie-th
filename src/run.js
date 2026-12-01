import OpenAI from "openai";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { createAsker } from "./cli/ask.js";
import { validateCompany, validateDescription, validateName, validateTone } from "./input.js";
import { fetchCompanyAnalysis } from "./helper/client.js";
import { buildConditioning } from "./conditioning.js";
import { DEFAULT_MODEL, generateEmail } from "./generate.js";
import { locationLabel } from "./prompt.js";

const INTERRUPTED = 130;
// Wording follows the brief; the "n/4" counter tells the user how far along they are.
const QUESTIONS = [
  { key: "recipientName", text: "1/4  Recipient's name: ", validate: validateName },
  { key: "companyName", text: "2/4  Company name: ", validate: validateCompany },
  {
    key: "description",
    text: "3/4  Short description of the company: ",
    validate: validateDescription,
  },
  { key: "tone", text: "4/4  Tone (direct or warm): ", validate: validateTone },
];
const INTRO = "Raphie outreach email writer. Four questions, then your email.\n\n";
// U+2500 box-drawing line, so the output rules' em dash ban never trips on the frame.
const DIVIDER = `${"\u2500".repeat(40)}\n`;

function parseOptions(argv) {
  const parsed = parseArgs({
    args: argv,
    options: { debug: { type: "boolean" }, "helper-fixture": { type: "string" } },
    allowPositionals: false,
  });
  return {
    debug: parsed.values.debug ?? false,
    fixture: parsed.values["helper-fixture"],
  };
}

// Returns null as soon as one answer is missing (input ended or the asker closed).
async function askAll(asker) {
  const answers = {};
  for (const question of QUESTIONS) {
    const answer = await asker.ask(question.text, question.validate);
    if (answer === null) return null;
    answers[question.key] = answer;
  }
  return answers;
}

// Closing the asker on Ctrl+C ends a pending question, even when stdin is a pipe.
async function askQuestions(stdin, stderr, signal) {
  const asker = createAsker({ input: stdin, output: stderr });
  const close = () => asker.close();
  signal.addEventListener("abort", close);
  try {
    return await askAll(asker);
  } finally {
    signal.removeEventListener("abort", close);
    asker.close();
  }
}

// Everything except the email goes to stderr, so `npm start > email.txt` saves only the email.
function writeIntro(stdin, stderr) {
  if (stdin.isTTY) stderr.write(INTRO);
}

function writeLookingUp(stdin, stderr, companyName) {
  // A terminal leaves the cursor right after the last answer; piped mode already ended it.
  if (stdin.isTTY) stderr.write("\n");
  stderr.write(`Looking up ${companyName}...\n`);
}

// The frame is only for a person reading a terminal; a redirected email stays clean.
function writeEmail(stdout, stderr, text) {
  if (stdout.isTTY) stderr.write(`\n${DIVIDER}`);
  stdout.write(`${text}\n`);
  if (stdout.isTTY) stderr.write(DIVIDER);
}

function writeFailure(stderr, error, blocks = []) {
  stderr.write(`${error}\n`);
  for (const block of blocks) {
    stderr.write(`${locationLabel(block)}: ${block.rule}\n`);
  }
}

function ruleList(items) {
  return items.map(item => item.rule).join(", ") || "none";
}

export function debugDetails(stderr, tier, helperResult, rounds) {
  stderr.write(`Helper tier: ${tier}\n`);
  if (helperResult.status === "ok") {
    stderr.write(`Helper fields: ${JSON.stringify(helperResult.fields)}\n`);
  }
  for (const round of rounds) {
    if (round.note) {
      stderr.write(`Validation round ${round.round}: ${round.note}\n`);
      continue;
    }
    const blocks = ruleList(round.blocks);
    const warnings = ruleList(round.warnings);
    stderr.write(`Validation round ${round.round}: blocks ${blocks}; warnings ${warnings}\n`);
  }
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function buildNote(tier, helperResult, result, started) {
  const confidence = helperResult.status === "ok"
    ? ` (${helperResult.fields.confidence.toFixed(2)})`
    : "";
  const elapsed = ((performance.now() - started) / 1000).toFixed(1);
  const repairs = plural(result.repairs, "repair");
  const warnings = plural(result.warnings.length, "warning");
  const parts = [`Helper: ${tier}${confidence}`, repairs, warnings, result.model, `${elapsed}s`];
  return parts.join(" · ");
}

function openAiClient(env) {
  return new OpenAI({ apiKey: env.OPENAI_API_KEY, timeout: 30_000, maxRetries: 2 });
}

async function lookUpHelper(companyName, options, env, fetch) {
  const fixture = options.fixture ?? env.HELPER_FIXTURE;
  const helperOptions = {};
  if (fixture) helperOptions.fixture = fixture;
  if (fetch) helperOptions.fetch = fetch;
  return fetchCompanyAnalysis(companyName, helperOptions);
}

async function runMain({ stdin, stdout, stderr, env, argv, client, fetch, signal }) {
  let options;
  try {
    options = parseOptions(argv);
  } catch {
    stderr.write("Invalid command line options. Use --debug or --helper-fixture <name>.\n");
    return 1;
  }

  writeIntro(stdin, stderr);
  const answers = await askQuestions(stdin, stderr, signal);
  if (answers === null || signal.aborted) return INTERRUPTED;

  if (!client && !env.OPENAI_API_KEY) {
    stderr.write("Missing OPENAI_API_KEY. Copy .env.example to .env and add your key.\n");
    return 1;
  }

  const started = performance.now();
  writeLookingUp(stdin, stderr, answers.companyName);
  const helperResult = await lookUpHelper(answers.companyName, options, env, fetch);
  if (signal.aborted) return INTERRUPTED;
  const helper = buildConditioning(helperResult);
  if (helperResult.status !== "ok") {
    stderr.write(`Helper unavailable (${helperResult.reason}). Using the description only.\n`);
  }

  stderr.write("Writing the email...\n");
  const rounds = [];
  const result = await generateEmail({ ...answers, helper }, {
    client: client ?? openAiClient(env),
    model: env.OPENAI_MODEL || DEFAULT_MODEL,
    signal,
    onProgress: round => rounds.push(round),
  });
  // After Ctrl+C nothing more is printed: no email and no error message.
  if (signal.aborted) return INTERRUPTED;

  if (!result.ok) {
    writeFailure(stderr, result.error, result.blocks);
    if (options.debug) debugDetails(stderr, helper.tier, helperResult, rounds);
    return 1;
  }

  writeEmail(stdout, stderr, result.text);
  stderr.write(`${buildNote(helper.tier, helperResult, result, started)}\n`);
  for (const warning of result.warnings) stderr.write(`${warning.rule}: ${warning.message}\n`);
  if (options.debug) debugDetails(stderr, helper.tier, helperResult, rounds);
  return 0;
}

// Ctrl+C aborts the run: the signal stops the questions and the OpenAI call.
// A second Ctrl+C falls through to Node's default and ends the process.
export async function run(options) {
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once("SIGINT", interrupt);
  try {
    return await runMain({ ...options, signal: controller.signal });
  } finally {
    process.removeListener("SIGINT", interrupt);
  }
}
