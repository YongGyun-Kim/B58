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

export const REQUIREMENTS = `# 로그인

## 목적

가입한 사용자는 이메일 주소와 비밀번호로 로그인해서 자기 정보를 보려고 한다.

## 용어

없음

## 요구사항

### 기능 요구사항

- FR1. 사용자가 맞는 비밀번호로 로그인을 요청하면, 시스템은 세션을 만든다.

### 비기능 요구사항

없음

## 범위 밖

- 소셜 로그인

## 가정

없음

## 미정

없음
`;

export const STORIES = `# 로그인 스토리

## US1.1

- 요구사항: FR1
- 스토리: 사용자로서, 비밀번호로 로그인하기를 원한다. 그래야 사용자가 자기 정보를 본다.
- 우선순위: 필수

### AC1.1.1

- Given 가입한 사용자가 있다
- When 사용자가 맞는 비밀번호로 로그인을 요청한다
- Then 시스템은 세션을 만든다
- 판정 방법: 자동 테스트

### AC1.1.2

- Given 가입한 사용자가 있다
- When 사용자가 틀린 비밀번호로 로그인을 요청한다
- Then 시스템은 세션을 만들지 않는다
- 판정 방법: 자동 테스트
`;

const SPEC_SESSION = "session-spec";

export function writeSpec(
  project: string,
  work: string,
  requirements = REQUIREMENTS,
  stories = STORIES,
): void {
  const dir = join(project, "docs", "work", work);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "requirements.md"), requirements);
  writeFileSync(join(dir, "stories.md"), stories);
}

export function userTypes(
  project: string,
  promptId: string,
  prompt = "승인",
  extra: object = {},
) {
  return hook(project, "user-prompt-submit", {
    session_id: SPEC_SESSION,
    prompt_id: promptId,
    prompt,
    ...extra,
  });
}

export function callsApprove(
  project: string,
  promptId: string | undefined,
  work: string,
  extra: object = {},
) {
  return hook(project, "pre-tool-use", {
    session_id: SPEC_SESSION,
    prompt_id: promptId,
    tool_name: "Bash",
    tool_input: { command: `b58 approve --work ${work}` },
    ...extra,
  });
}

export function requestApproval(
  project: string,
  work: string,
  title = "로그인",
) {
  b58(project, "start", work, "--title", title);
  writeSpec(project, work);
  return b58(project, "report", "--work", work);
}

export function startDeveloping(
  project: string,
  work = "add-login",
  title = "로그인",
) {
  requestApproval(project, work, title);
  userTypes(project, `prompt-${work}`);
  callsApprove(project, `prompt-${work}`, work);
  b58(project, "approve", "--work", work);
  return b58(project, "report", "--work", work);
}

export function verifierStops(project: string, message: string) {
  return hook(project, "subagent-stop", {
    session_id: "session-1",
    agent_id: "agent-verifier",
    agent_type: "b58-verifier",
    last_assistant_message: message,
  });
}
