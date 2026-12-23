import type { Readable, Writable } from "stream";

type TerminalInput = Readable & { setRawMode?: (raw: boolean) => unknown };

/** An error whose text is safe and useful to print to the operator as is. */
export class OperatorMessage extends Error {}

/** Reads lines from a terminal in raw mode, so hidden answers are never echoed. */
export function createPrompter(input: TerminalInput, output: Writable) {
  let pending = "";
  input.setEncoding("utf8");

  return async function ask(question: string, { hidden = false } = {}): Promise<string> {
    // Raw mode first: anything typed after the prompt appears must already be hidden.
    input.setRawMode?.(true);
    output.write(question);
    let answer: string[] = [];
    try {
      return await new Promise<string>((resolve, reject) => {
        const finish = (settle: () => void) => {
          input.off("data", onData);
          input.off("end", onEnd);
          input.pause();
          settle();
        };
        const consume = () => {
          while (pending) {
            const char = String.fromCodePoint(pending.codePointAt(0)!);
            pending = pending.slice(char.length);
            if (char === "\r" || char === "\n") {
              const line = answer.join("");
              return finish(() => resolve(line));
            }
            if (char === "\u0003" || char === "\u0004") return finish(() => reject(new OperatorMessage("Cancelled")));
            if (char === "\u007f" || char === "\b") {
              if (answer.pop() !== undefined && !hidden) output.write("\b \b");
              continue;
            }
            if (char === "\u001b") { pending = ""; continue; } // arrow and function keys
            if (char < " ") continue;
            answer.push(char);
            if (!hidden) output.write(char);
          }
        };
        const onData = (chunk: string) => { pending += chunk; consume(); };
        const onEnd = () => finish(() => reject(new OperatorMessage("Input closed")));
        input.on("data", onData);
        input.on("end", onEnd);
        input.resume();
        consume();
      });
    } finally {
      answer = [];
      input.setRawMode?.(false);
      output.write("\n");
    }
  };
}
