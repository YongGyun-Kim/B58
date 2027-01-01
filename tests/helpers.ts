import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const CLI = join(import.meta.dir, "..", "core", "engine", "cli.ts");

const FAKE_DIR = ".fake";
export const FAKE_LINT_FILE = `${FAKE_DIR}/lint.mjs`;
export const FAKE_TEST_FILE = `${FAKE_DIR}/test.mjs`;

const FAKE_LINT = `import { existsSync } from "node:fs";
const failing = existsSync("lint-fails");
console.log(JSON.stringify({ ok: !failing, failing: failing ? ["a.ts"] : [] }));
process.exit(failing ? 1 : 0);
`;

const FAKE_TEST = `import { existsSync } from "node:fs";
const failing = existsSync("test-fails");
console.log(JSON.stringify({ ok: !failing }));
process.exit(failing ? 1 : 0);
`;

export const LOGIN_TESTS = `test("AC1.1.1 맞는 비밀번호로 로그인하면 세션을 만든다", () => {});
test("AC1.1.2 틀린 비밀번호로 로그인하면 세션을 만들지 않는다", () => {});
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

export function useCommand(
  project: string,
  id: string,
  command: string[],
): void {
  const file = join(project, ".b58", "config.json");
  const config = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : { comments: "off", checks: {} };
  config.checks[id] = { command };
  mkdirSync(join(project, ".b58"), { recursive: true });
  writeFileSync(file, JSON.stringify(config));
}

export function useLintCommand(project: string, command: string[]): void {
  useCommand(project, "lint", command);
}

// 주석 규칙을 고른 프로젝트로 만든다. 고르지 않으면 요구사항을 승인할 수 없다.
export function chooseComments(project: string, rule = "off"): void {
  mkdirSync(join(project, ".b58"), { recursive: true });
  writeFileSync(
    join(project, ".b58", "config.json"),
    JSON.stringify({ comments: rule }),
  );
}

// 검사 명령도 테스트 파일도 없는 프로젝트다. 주석 규칙은 껐다.
export function makeEmptyProject(): string {
  const project = mkdtempSync(join(tmpdir(), "b58-empty-"));
  chooseComments(project);
  return project;
}

// lint와 테스트 명령, 끈 주석 규칙을 .b58/config.json에 적고, STORIES의 자동 테스트 기준을 이름에 쓴 테스트 파일을 둔다.
// 가짜 검사 명령은 점으로 시작하는 폴더에 둔다. 엔진이 제품 코드로 세지 않아서 빈 프로젝트로 시작한다.
export function makeProject(): string {
  const project = mkdtempSync(join(tmpdir(), "b58-test-"));
  mkdirSync(join(project, FAKE_DIR));
  writeFileSync(join(project, FAKE_LINT_FILE), FAKE_LINT);
  writeFileSync(join(project, FAKE_TEST_FILE), FAKE_TEST);
  useCommand(project, "lint", [process.execPath, FAKE_LINT_FILE]);
  useCommand(project, "test", [process.execPath, FAKE_TEST_FILE]);
  mkdirSync(join(project, "tests"));
  writeFileSync(join(project, "tests", "login.test.ts"), LOGIN_TESTS);
  return project;
}

export const REQUIREMENTS = `# 로그인

크기: 보통

## 목적

가입한 사용자는 이메일 주소와 비밀번호로 로그인해서 자기 정보를 보려고 한다.

## 용어

없음

## 요구사항

### 기능 요구사항

- FR1. 사용자가 맞는 비밀번호로 로그인을 요청하면, 시스템은 세션을 만든다. [요청]

### 비기능 요구사항

없음

## 범위 밖

- 소셜 로그인

## 바뀌는 곳

- 입구: 없음
- 데이터: 없음
- 의존성: 없음

## 결정

없음

## 가정

없음

## 미정

없음
`;

export const SMALL_REQUIREMENTS = `# 로그인

크기: 작음

## 목적

가입한 사용자는 이메일 주소와 비밀번호로 로그인해서 자기 정보를 보려고 한다.

## 용어

없음

## 요구사항

### 기능 요구사항

- FR1. 사용자가 맞는 비밀번호로 로그인을 요청하면, 시스템은 세션을 만든다. [요청]
  - Given 가입한 사용자가 있다
  - When 사용자가 맞는 비밀번호로 로그인을 요청한다
  - Then 시스템은 세션을 만든다
  - 판정 방법: 자동 테스트
- FR2. 사용자가 틀린 비밀번호로 로그인을 요청하면, 시스템은 "비밀번호를 다시 확인해 주세요" 문구를 표시한다. [요청, D1]
  - Given 가입한 사용자가 있다
  - When 사용자가 틀린 비밀번호로 로그인을 요청한다
  - Then 사용자가 문구를 읽고 비밀번호를 다시 입력할 것을 안다
  - 판정 방법: 사용자 확인

### 비기능 요구사항

없음

## 범위 밖

- 소셜 로그인

## 바뀌는 곳

- 입구: 없음
- 데이터: 없음
- 의존성: 없음

## 결정

- D1. 틀린 비밀번호의 안내 문구는 "비밀번호를 다시 확인해 주세요"로 한다.
  - 이유: 이메일 주소가 가입되어 있는지 알리지 않는다.
  - 근거: 시작값
  - 버린 선택지: "비밀번호가 틀렸어요". 이메일 주소가 가입되어 있다는 것을 알린다.

## 가정

- A1. 사용자는 이메일 주소를 하나만 가진다. 이유: 가입 화면이 이메일 주소를 하나만 받는다.

## 미정

- T1. 로그인 실패 횟수의 상한
  - 해결 방법: 보안 담당자에게 묻는다
  - 담당: 사용자
  - 빠지는 것: 로그인 실패 횟수에 따른 계정 잠금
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

// AC1.1.2를 검증 에이전트가 실행해서 확인한다.
export const RUN_STORIES = STORIES.replace(
  /(### AC1\.1\.2[\s\S]*?)판정 방법: 자동 테스트/,
  "$1판정 방법: 실행 확인",
);

const SPEC_SESSION = "session-spec";

// 근거 파일로 tsconfig.json과 src/app/page.tsx를 가리키는 컨벤션 문서다. 두 파일이 있는 프로젝트에 쓴다.
export const CONVENTIONS = `# 컨벤션

## 스택

- CV1. TypeScript로 쓴다. 근거: \`tsconfig.json\`

## 폴더와 파일

- CV2. 화면은 src/app 아래에 Next.js 앱 라우터의 page 파일로 둔다. 근거: \`src/app/page.tsx\`

## 코드

없음

## 테스트

없음
`;

export function writeConventions(project: string, text = CONVENTIONS): void {
  mkdirSync(join(project, "docs"), { recursive: true });
  writeFileSync(join(project, "docs", "conventions.md"), text);
}

export function writeSpec(
  project: string,
  work: string,
  requirements = REQUIREMENTS,
  stories: string | null = STORIES,
): void {
  const dir = join(project, "docs", "work", work);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "requirements.md"), requirements);
  if (stories === null) {
    rmSync(join(dir, "stories.md"), { force: true });
  } else {
    writeFileSync(join(dir, "stories.md"), stories);
  }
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

export function callsCancel(
  project: string,
  promptId: string | undefined,
  work: string,
  extra: object = {},
) {
  return hook(project, "pre-tool-use", {
    session_id: SPEC_SESSION,
    prompt_id: promptId,
    tool_name: "Bash",
    tool_input: {
      command: `b58 cancel --work ${work} --reason "사용자가 그만두라고 했다"`,
    },
    ...extra,
  });
}

export function callsReport(
  project: string,
  promptId: string | undefined,
  work: string,
  extra: object = {},
) {
  return hook(project, "pre-tool-use", {
    session_id: SPEC_SESSION,
    prompt_id: promptId,
    tool_name: "Bash",
    tool_input: { command: `b58 report --work ${work}` },
    ...extra,
  });
}

export function callsComments(
  project: string,
  promptId: string | undefined,
  rule: string,
  extra: object = {},
) {
  return hook(project, "pre-tool-use", {
    session_id: SPEC_SESSION,
    prompt_id: promptId,
    tool_name: "Bash",
    tool_input: { command: `b58 comments ${rule}` },
    ...extra,
  });
}

export function userChoosesComments(project: string, rule: string) {
  const prompt = `prompt-comments-${rule}`;
  userTypes(project, prompt, "주석 규칙을 바꿔 줘");
  callsComments(project, prompt, rule);
  return b58(project, "comments", rule);
}

export function requestApproval(
  project: string,
  work: string,
  title = "로그인",
  requirements = REQUIREMENTS,
  stories: string | null = STORIES,
) {
  b58(project, "start", work, "--title", title);
  writeSpec(project, work, requirements, stories);
  return b58(project, "report", "--work", work);
}

export function startDeveloping(
  project: string,
  work = "add-login",
  title = "로그인",
  requirements = REQUIREMENTS,
  stories: string | null = STORIES,
) {
  requestApproval(project, work, title, requirements, stories);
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

export function advisorStops(
  project: string,
  message: string,
  extra: object = {},
) {
  return hook(project, "subagent-stop", {
    session_id: SPEC_SESSION,
    agent_id: "agent-advisor",
    agent_type: "b58-advisor",
    last_assistant_message: message,
    ...extra,
  });
}

export type CheckEntry = {
  id: string;
  passed?: boolean;
  skipped?: boolean;
  reason?: string;
  output?: Record<string, unknown> & {
    reason?: string;
    next?: string;
    verdict?: string | null;
    source?: string;
  };
  [key: string]: unknown;
};

export function checkOf(json: { checks: CheckEntry[] }, id: string) {
  const found = json.checks.find((check) => check.id === id);
  if (found === undefined) throw new Error(`검사 ${id}가 출력에 없다.`);
  return found;
}

export function approveCurrent(project: string, work: string, prompt: string) {
  userTypes(project, prompt);
  callsApprove(project, prompt, work);
  return b58(project, "approve", "--work", work);
}
