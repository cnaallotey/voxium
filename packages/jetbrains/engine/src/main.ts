/**
 * The process the JetBrains plugin runs: one JSON message per line on stdin, one answer per line on stdout. It opens no
 * port and makes no network request, and ends when the IDE closes its stdin, so none is left behind when the IDE dies.
 */
import { PROTOCOL, Server, type Reply, type Request } from "./server.js";

// Only answers belong on stdout.
console.log = console.info = console.debug = console.error;

const send = (reply: Reply) => void process.stdout.write(`${JSON.stringify(reply)}\n`);
const server = new Server(send);

function receive(line: string): void {
  if (!line.trim()) return;
  try {
    server.receive(JSON.parse(line) as Request);
  } catch (err) {
    console.error(`Voxium could not read a request: ${(err as Error).message}`);
  }
}

let rest = "";
let waiting = false;
process.stdin.setEncoding("utf8");
// Split by hand: node:readline also ends a line at U+2028, which a source file may hold and JSON does not escape.
process.stdin.on("data", (chunk: string) => {
  const lines = (rest + chunk).split("\n");
  rest = lines.pop()!;
  for (const line of lines) receive(line);
  if (waiting || !lines.length) return;
  waiting = true;
  // After the requests that came with this one, so that only the newest check runs.
  setImmediate(() => {
    waiting = false;
    server.flush();
  });
});
process.stdin.on("end", () => process.exit(0));

// The IDE is gone.
process.stdout.on("error", () => process.exit(0));

send({ type: "hello", protocol: PROTOCOL });
