// Pure grading for the golden eval cases. No file access, no network, no model.
import { parseEmailText } from "../src/render.js";
import { validateEmail } from "../src/validate.js";

// run() prints this note to stderr after an email, e.g. "Helper: high (0.85) · 1 repair ·".
// It is not anchored to a line start because the prompts before it end without a newline.
const TIER_PATTERN = /\bHelper: (\w+)/u;
const REPAIRS_PATTERN = /· (\d+) repairs? ·/u;

export function parseBuildNote(stderr) {
  const tierMatch = stderr.match(TIER_PATTERN);
  const repairsMatch = stderr.match(REPAIRS_PATTERN);
  return {
    tier: tierMatch ? tierMatch[1] : null,
    repairs: repairsMatch ? Number(repairsMatch[1]) : null,
  };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

// Whole words or phrases only, ignoring case, so "withdraw" does not match "withdrawal".
function containsPhrase(text, phrase) {
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(phrase)}(?![\\p{L}\\p{N}])`, "iu");
  return pattern.test(text);
}

// JSON.stringify shows a line break as \n, which keeps two-line sign-offs readable.
function quote(value) {
  return JSON.stringify(value);
}

function checkExitCode(expected, observed) {
  if (observed.exitCode === expected.exitCode) return [];
  return [`Exit code was ${observed.exitCode} but expected ${expected.exitCode}.`];
}

function gradeRejected(testCase, observed) {
  const failures = checkExitCode(testCase.expect, observed);
  if (observed.stdout !== "") {
    failures.push("Something was printed, but this input should have been rejected.");
  }
  return { pass: failures.length === 0, failures, warnings: [] };
}

// The validator needs the same context the tool used, including the helper conditioning.
function validationContext(testCase, helper) {
  const context = { ...testCase.input };
  if (helper) context.helper = helper;
  return context;
}

function checkBlocks(blocks) {
  return blocks.map(block => `The email breaks the "${block.rule}" rule: ${block.message}`);
}

function checkGreetingAndSignoff(expected, email) {
  const failures = [];
  if (email.greeting !== expected.greeting) {
    failures.push(`Greeting was ${quote(email.greeting)} but expected ${quote(expected.greeting)}.`);
  }
  if (email.signoff !== expected.signoff) {
    failures.push(`Sign-off was ${quote(email.signoff)} but expected ${quote(expected.signoff)}.`);
  }
  return failures;
}

function checkPhrases(expected, text) {
  const failures = [];
  for (const phrase of expected.mustInclude ?? []) {
    if (!containsPhrase(text, phrase)) {
      failures.push(`The email is missing the required phrase ${quote(phrase)}.`);
    }
  }
  for (const group of expected.mustIncludeAny ?? []) {
    if (!group.some(phrase => containsPhrase(text, phrase))) {
      const list = group.map(quote).join(", ");
      failures.push(`The email contains none of these phrases: ${list}.`);
    }
  }
  for (const phrase of expected.mustNotInclude ?? []) {
    if (containsPhrase(text, phrase)) {
      failures.push(`The email contains the forbidden phrase ${quote(phrase)}.`);
    }
  }
  return failures;
}

function checkTier(expected, stderr) {
  const { tier } = parseBuildNote(stderr);
  if (tier === expected.tier) return [];
  return [`Helper tier was ${quote(tier)} but expected ${quote(expected.tier)}.`];
}

function gradeEmail(testCase, observed, helper) {
  const expected = testCase.expect;
  const failures = checkExitCode(expected, observed);
  if (observed.stdout.trim() === "") {
    failures.push("No email was printed.");
    return { pass: false, failures, warnings: [] };
  }

  const email = parseEmailText(observed.stdout);
  const result = validateEmail(email, validationContext(testCase, helper));
  failures.push(...checkBlocks(result.blocks));
  failures.push(...checkGreetingAndSignoff(expected, email));
  failures.push(...checkPhrases(expected, observed.stdout));
  failures.push(...checkTier(expected, observed.stderr));

  // Warnings flag style concerns the brief does not make hard rules, so they never fail a case.
  const warnings = result.warnings.map(warning => warning.rule);
  return { pass: failures.length === 0, failures, warnings };
}

// observed = { exitCode, stdout, stderr }. helper is the buildConditioning result for the
// case's fixture; the caller loads it so this module stays free of I/O.
export function gradeCase(testCase, observed, helper = null) {
  if (testCase.expect.outcome === "rejected") return gradeRejected(testCase, observed);
  return gradeEmail(testCase, observed, helper);
}
