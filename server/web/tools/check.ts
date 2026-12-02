/**
 * Runs every check and reports which failed. Light steps run together first;
 * heavy ones run one at a time after, since each already uses every core.
 * A failure doesn't stop the rest.
 */
import { spawn } from "node:child_process";

const LIGHT = ["format:check", "check:api"];
const HEAVY = ["typecheck", "lint", "test"];

interface Result {
  script: string;
  ok: boolean;
  seconds: number;
}

// Buffered children don't see a TTY, so they'd drop their colours.
const env = process.stdout.isTTY
  ? { ...process.env, FORCE_COLOR: "1" }
  : process.env;

function run(script: string, buffered: boolean): Promise<Result> {
  const started = performance.now();
  return new Promise((resolve) => {
    const child = spawn("npm", ["run", "--silent", script], {
      env,
      stdio: buffered ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    const output: Buffer[] = [];
    child.stdout?.on("data", (chunk: Buffer) => output.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => output.push(chunk));
    const finish = (ok: boolean) => {
      const seconds = (performance.now() - started) / 1000;
      if (buffered && !ok) {
        console.log(`\n── ${script} failed ──`);
        process.stdout.write(Buffer.concat(output));
      }
      resolve({ script, ok, seconds });
    };
    child.on("error", (error) => {
      output.push(Buffer.from(`${error.message}\n`));
      finish(false);
    });
    child.on("close", (code) => finish(code === 0));
  });
}

const results: Result[] = [];

console.log(`── ${LIGHT.join(", ")} ──`);
results.push(...(await Promise.all(LIGHT.map((script) => run(script, true)))));

for (const script of HEAVY) {
  console.log(`\n── ${script} ──`);
  results.push(await run(script, false));
}

console.log("\n── summary ──");
for (const { script, ok, seconds } of results) {
  console.log(
    `${ok ? "pass" : "FAIL"}  ${script.padEnd(14)} ${seconds.toFixed(1)}s`,
  );
}
const failed = results.filter((result) => !result.ok);
if (failed.length > 0) {
  console.log(`\nFailed: ${failed.map((result) => result.script).join(", ")}`);
  process.exitCode = 1;
}
