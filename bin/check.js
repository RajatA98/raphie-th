import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { parseEmailText } from "../src/render.js";
import { validateEmail } from "../src/validate.js";

const OPTIONS = {
  company: { type: "string" },
  description: { type: "string" },
  tone: { type: "string" },
  recipient: { type: "string" },
};

function writeViolation(write, violation) {
  const label = violation.severity === "block" ? "BLOCK" : "WARN";
  const location = violation.paragraph
    ? ` (paragraph ${violation.paragraph}, sentence ${violation.sentence})`
    : "";
  write(`${label} ${violation.rule}${location}: ${violation.message}\n`);
}

function writeSummary(write, blocks, warnings) {
  if (blocks.length === 0 && warnings.length === 0) {
    write("All clear: 0 blocks, 0 warnings.\n");
    return;
  }

  write(`Summary: ${blocks.length} blocks, ${warnings.length} warnings.\n`);
}

export async function runCheck(args = process.argv.slice(2), io = {}) {
  const write = io.write ?? ((text) => process.stdout.write(text));
  const read = io.read ?? readFile;
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: OPTIONS });
  } catch {
    write("Error: invalid arguments.\n");
    return 2;
  }
  const { values, positionals } = parsed;

  if (values.tone !== undefined && !["direct", "warm"].includes(values.tone)) {
    write("Error: tone must be direct or warm.\n");
    return 2;
  }

  if (!positionals[0]) {
    write("Error: missing file.\n");
    return 2;
  }

  let emailText;
  try {
    emailText = await read(positionals[0], "utf8");
  } catch {
    write(`Error: cannot read file ${positionals[0]}.\n`);
    return 2;
  }

  const suppliedContext = {
    companyName: values.company,
    description: values.description,
    tone: values.tone,
    recipientName: values.recipient,
  };
  const context = Object.fromEntries(
    Object.entries(suppliedContext).filter(([, value]) => value !== undefined),
  );
  const { blocks, warnings } = validateEmail(parseEmailText(emailText), context);

  for (const violation of [...blocks, ...warnings]) {
    writeViolation(write, violation);
  }
  writeSummary(write, blocks, warnings);

  return blocks.length > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  runCheck().then((exitCode) => {
    process.exitCode = exitCode;
  }).catch((error) => {
    console.log(`Error: ${error.message}`);
    process.exitCode = 2;
  });
}
