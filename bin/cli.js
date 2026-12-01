#!/usr/bin/env node
import { run } from "../src/run.js";

run({
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
  env: process.env,
  argv: process.argv.slice(2),
}).then(code => {
  process.exitCode = code;
}).catch(error => {
  const debug = process.argv.includes("--debug");
  if (debug && error?.stack) {
    process.stderr.write(`${error.stack}\n`);
  } else {
    const message = String(error?.message ?? "CLI failed").replace(/[\r\n]+/gu, " ");
    process.stderr.write(`${message}\n`);
  }
  process.exitCode = 1;
});
