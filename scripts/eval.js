// Golden eval runner: runs each case through the real tool and grades it with code only.
// Usage: npm run eval [-- --case <id>] [-- --show]
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { run } from "../src/run.js";
import { fetchCompanyAnalysis } from "../src/helper/client.js";
import { buildConditioning } from "../src/conditioning.js";
import { gradeCase, parseBuildNote } from "../evals/grade.js";

const GOLDEN_PATH = new URL("../evals/golden.json", import.meta.url);
const INPUT_FIELDS = ["recipientName", "companyName", "description", "tone"];
const COLUMNS = [
  { title: "case", width: 24 },
  { title: "result", width: 7 },
  { title: "tier", width: 7 },
  { title: "repairs", width: 8 },
  { title: "warnings", width: 9 },
  { title: "seconds", width: 7 },
];

function readOptions() {
  const parsed = parseArgs({
    options: { case: { type: "string" }, show: { type: "boolean" } },
    allowPositionals: false,
  });
  return { caseId: parsed.values.case, show: parsed.values.show ?? false };
}

async function loadCases(caseId) {
  const cases = JSON.parse(await readFile(GOLDEN_PATH, "utf8"));
  if (!caseId) return cases;
  return cases.filter(testCase => testCase.id === caseId);
}

// A fake stdin that answers the four CLI questions in order, one line each.
function answersStream(testCase) {
  const lines = INPUT_FIELDS.map(field => `${testCase.input[field]}\n`);
  return Readable.from(lines);
}

function captureStream() {
  const stream = { text: "" };
  stream.write = value => {
    stream.text += value;
  };
  return stream;
}

// The case's fixture always wins over any HELPER_FIXTURE in the real environment.
function caseEnv(testCase) {
  const env = { ...process.env };
  delete env.HELPER_FIXTURE;
  if (testCase.helperFixture) env.HELPER_FIXTURE = testCase.helperFixture;
  return env;
}

// The grader needs the same conditioning the tool saw. Fixtures load from disk, never the network.
async function helperFor(testCase) {
  if (!testCase.helperFixture) return null;
  const options = { fixture: testCase.helperFixture };
  const result = await fetchCompanyAnalysis(testCase.input.companyName, options);
  return buildConditioning(result);
}

async function runCase(testCase) {
  const stdout = captureStream();
  const stderr = captureStream();
  const started = performance.now();
  const exitCode = await run({
    stdin: answersStream(testCase),
    stdout,
    stderr,
    env: caseEnv(testCase),
    argv: [],
  });
  const seconds = (performance.now() - started) / 1000;
  const observed = { exitCode, stdout: stdout.text, stderr: stderr.text };
  const grade = gradeCase(testCase, observed, await helperFor(testCase));
  return { testCase, observed, grade, seconds };
}

function formatRow(values) {
  const cells = values.map((value, index) => String(value).padEnd(COLUMNS[index].width));
  return cells.join(" ").trimEnd();
}

function tableRow(outcome) {
  const note = parseBuildNote(outcome.observed.stderr);
  return formatRow([
    outcome.testCase.id,
    outcome.grade.pass ? "PASS" : "FAIL",
    note.tier ?? "-",
    note.repairs ?? "-",
    outcome.grade.warnings.length,
    outcome.seconds.toFixed(1),
  ]);
}

function printShow(outcome) {
  console.log(`--- ${outcome.testCase.id} (exit ${outcome.observed.exitCode})`);
  console.log(outcome.observed.stdout.trim() || "(nothing printed)");
  if (outcome.grade.warnings.length > 0) {
    console.log(`warnings: ${outcome.grade.warnings.join(", ")}`);
  }
  console.log("");
}

function printReport(outcomes, show) {
  if (show) outcomes.forEach(printShow);
  console.log(formatRow(COLUMNS.map(column => column.title)));
  outcomes.forEach(outcome => console.log(tableRow(outcome)));

  const failed = outcomes.filter(outcome => !outcome.grade.pass);
  for (const outcome of failed) {
    console.log("");
    console.log(`${outcome.testCase.id} failed:`);
    outcome.grade.failures.forEach(failure => console.log(`  - ${failure}`));
  }
  console.log("");
  console.log(`${outcomes.length - failed.length}/${outcomes.length} passed`);
  return failed.length === 0;
}

async function main() {
  let options;
  try {
    options = readOptions();
  } catch (error) {
    console.log(`${error.message}. Use --case <id> and --show.`);
    return 1;
  }
  if (!process.env.OPENAI_API_KEY) {
    console.log("OPENAI_API_KEY is not set, so no eval cases were run.");
    return 1;
  }

  const cases = await loadCases(options.caseId);
  if (cases.length === 0) {
    console.log(`No golden case has the id "${options.caseId}".`);
    return 1;
  }

  // One at a time, so the seconds column measures each case on its own.
  const outcomes = [];
  for (const testCase of cases) {
    outcomes.push(await runCase(testCase));
  }
  return printReport(outcomes, options.show) ? 0 : 1;
}

process.exitCode = await main();
