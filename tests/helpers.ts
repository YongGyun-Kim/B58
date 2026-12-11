import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const CLI = join(import.meta.dir, "..", "core", "engine", "cli.ts");

const FAKE_LINT = `import { existsSync } from "node:fs";
const failing = existsSync("lint-fails");
console.log(JSON.stringify({ ok: !failing, failing: failing ? ["a.ts"] : [] }));
process.exit(failing ? 1 : 0);
`;

export function run(cwd: string, args: string[], input?: unknown) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: "utf8",
    input: input === undefined ? undefined : JSON.stringify(input),
  });
  return {
    code: result.status,
    stdout: result.stdout.trim(),
    stderr: result.stderr.trim(),
  };
}

export function b58(cwd: string, ...args: string[]) {
  const { code, stdout, stderr } = run(cwd, args);
  return { code, json: JSON.parse(code === 2 ? stderr : stdout) };
}

export function hook(cwd: string, name: string, input: object) {
  return run(cwd, ["hook", name], { cwd, ...input });
}

export function useLintCommand(project: string, command: string[]): void {
  mkdirSync(join(project, ".b58"), { recursive: true });
  writeFileSync(
    join(project, ".b58", "config.json"),
    JSON.stringify({ checks: { lint: { command } } }),
  );
}

export function makeProject(): string {
  const project = mkdtempSync(join(tmpdir(), "b58-test-"));
  writeFileSync(join(project, "fake-lint.mjs"), FAKE_LINT);
  useLintCommand(project, [process.execPath, "fake-lint.mjs"]);
  return project;
}

export function verifierStops(project: string, message: string) {
  return hook(project, "subagent-stop", {
    session_id: "session-1",
    agent_id: "agent-verifier",
    agent_type: "b58-verifier",
    last_assistant_message: message,
  });
}
