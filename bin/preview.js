#!/usr/bin/env node
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { fetchCompanyAnalysis } from "../src/helper/client.js";
import { buildConditioning } from "../src/conditioning.js";

function createLineIterator(lines, input) {
  if (lines) return { iterator: lines[Symbol.iterator](), readline: null };

  const readline = createInterface({ input, terminal: false });
  return { iterator: readline[Symbol.asyncIterator](), readline };
}

function normalizeInputLine(value) {
  return String(value).replace(/\r$/, "");
}

async function readInputLines(iterator, readline, stderr) {
  const values = [];
  while (values.length < 4) {
    const next = await iterator.next();
    if (next.done) {
      if (readline) readline.close();
      stderr("Usage: provide recipient name, company name, description, and tone on four lines.\n");
      return null;
    }
    values.push(normalizeInputLine(next.value));
  }

  // Piped input may stay open after its fourth line, so close it once input is complete.
  if (readline) readline.close();
  return values;
}

export async function runPreview({
  lines,
  input = process.stdin,
  stdout = value => process.stdout.write(value),
  stderr = value => process.stderr.write(value),
  options = {},
} = {}) {
  const { iterator, readline } = createLineIterator(lines, input);
  const values = await readInputLines(iterator, readline, stderr);
  if (!values) return 1;

  const companyName = values[1];
  stderr(`Analyzing ${companyName} with the helper.\n`);

  const result = await fetchCompanyAnalysis(companyName, options);
  const conditioning = buildConditioning(result);
  if (result.status !== "ok") {
    stderr(`Helper unavailable (${result.reason}). Using the description only.\n`);
  }

  const confidence = result.status === "ok"
    ? ` (confidence ${result.fields.confidence})`
    : "";
  stdout(`Tier: ${conditioning.tier}${confidence}\n${conditioning.text}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runPreview().then(code => {
    process.exitCode = code;
  }).catch(() => {
    process.stderr.write("Preview failed.\n");
    process.exitCode = 1;
  });
}
