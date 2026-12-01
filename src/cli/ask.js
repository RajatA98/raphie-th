import { createInterface } from "node:readline";

export function createAsker({ input, output }) {
  const readline = createInterface({ input, output, terminal: Boolean(input.isTTY) });
  const lines = readline[Symbol.asyncIterator]();

  async function ask(question, validate) {
    for (;;) {
      output.write(question);
      const { value, done } = await lines.next();
      if (done) return null;
      // A terminal echoes the answer and its newline; piped input does not.
      if (!input.isTTY) output.write("\n");
      const result = validate(value);
      if (result.ok) return result.value;
      output.write(`${result.error}\n`);
    }
  }

  return { ask, close: () => readline.close() };
}
