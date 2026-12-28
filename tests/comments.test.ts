import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { findComments } from "../core/engine/comments.ts";
import { findRuleChange } from "../core/engine/hooks.ts";
import {
  approveCurrent,
  b58,
  callsApprove,
  checkOf,
  hook,
  makeProject,
  requestApproval,
  SMALL_REQUIREMENTS,
  userTypes,
  writeConventions,
} from "./helpers.ts";

const WORK = "add-login";
const SESSION = "session-spec";
const RULES = ["off", "new", "all"];
const COMMENTED = `// 세션을 만든다
export function login() {
  /* 임시 값 */
  return "session";
}
`;

let project = "";

function write(path: string, content: string): void {
  mkdirSync(dirname(join(project, path)), { recursive: true });
  writeFileSync(join(project, path), content);
}

function git(...args: string[]): void {
  const result = spawnSync("git", args, { cwd: project, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
}

function commitAll(): void {
  git("init", "-q", "-b", "main");
  git("config", "user.name", "b58");
  git("config", "user.email", "me@example.com");
  git("config", "commit.gpgsign", "false");
  git("add", "-A", "--", ".", ":(exclude,glob)**/.b58/**");
  git("commit", "-q", "-m", "처음");
}

function readSettings() {
  return JSON.parse(readFileSync(join(project, ".b58", "config.json"), "utf8"));
}

// 주석 규칙을 고르지 않은 상태로 되돌린다.
function forgetRule(): void {
  const { comments, ...rest } = readSettings();
  write(".b58/config.json", JSON.stringify(rest));
}

// 컨벤션 문서와 제품 코드가 있는 TypeScript 프로젝트를 git에 커밋한다.
function writeProduct(files: Record<string, string>): void {
  write("tsconfig.json", "{}");
  write("src/app/page.tsx", "export const page = 1;\n");
  writeConventions(project);
  for (const [path, content] of Object.entries(files)) write(path, content);
  commitAll();
}

function request() {
  return requestApproval(project, WORK, "로그인", SMALL_REQUIREMENTS, null);
}

function develop(rule: string): void {
  b58(project, "comments", rule);
  request();
  approveCurrent(project, WORK, "prompt-requirements");
  expect(b58(project, "report").json.nextStage).toBe("10-develop");
}

function commentCheck() {
  return checkOf(b58(project, "report").json, "comments");
}

// 개발 단계부터 마지막 단계까지 통과시키고 마지막 요약의 주석 칸을 돌려준다.
function finish(...outside: string[]) {
  write(
    "tests/login.test.ts",
    'test("FR1 로그인하면 세션을 만든다", () => {});',
  );
  const reasons = outside.map((path) => `- \`${path}\`: 시험에 쓰는 파일이다`);
  write("docs/features/_outside.md", `# 지도 밖\n\n${reasons.join("\n")}\n`);
  let last = b58(project, "report").json;
  while (last.passed && last.nextStage !== null) {
    last = b58(project, "report").json;
  }
  expect(last.passed).toBe(true);
  return last.summary.comments;
}

function callsComments(prompt: string, rule: string, extra: object = {}) {
  return hook(project, "pre-tool-use", {
    session_id: SESSION,
    prompt_id: prompt,
    tool_name: "Bash",
    tool_input: { command: `b58 comments ${rule}` },
    ...extra,
  });
}

// 훅이 거부하면 Claude Code는 명령을 실행하지 않는다.
function agentChooses(prompt: string, rule: string, extra: object = {}) {
  const verdict = callsComments(prompt, rule, extra);
  if (verdict.code === 0) b58(project, "comments", rule);
  return verdict;
}

function reportInSession(prompt: string) {
  hook(project, "pre-tool-use", {
    session_id: SESSION,
    prompt_id: prompt,
    tool_name: "Bash",
    tool_input: { command: `b58 report --work ${WORK}` },
  });
  return b58(project, "report");
}

beforeEach(() => {
  project = makeProject();
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

test("AC1.1.1 고른 적이 없으면 next가 선택지 세 개와 이미 있는 주석의 수를 준다", () => {
  forgetRule();
  writeProduct({ "src/login.ts": COMMENTED, "src/logout.js": "// 끝낸다\n" });
  request();

  const { comments } = b58(project, "next").json;

  expect(comments.choice).toBeNull();
  expect(comments.rule).toBeNull();
  expect(comments.question.existing).toEqual({ comments: 3, files: 2 });
  const options: { value: string; title: string; result: string }[] =
    comments.question.options;
  expect(options.map((option) => option.value)).toEqual(RULES);
  expect(options.map((option) => option.title)).toEqual([
    "끔",
    "새 주석만",
    "이미 있는 주석도",
  ]);
  expect(new Set(options.map((option) => option.result)).size).toBe(3);
});

test("승인 요청의 review에도 같은 선택지가 있고 안내가 함께 물으라고 한다", () => {
  forgetRule();
  writeProduct({ "src/login.ts": COMMENTED });

  const { json } = request();

  expect(json.waitingFor).toBe("approval");
  expect(json.review.comments).toEqual(
    b58(project, "next").json.comments.question,
  );
  expect(json.review.comments.next).toContain("끔(off)으로 저장한다고 쓴다");
  expect(json.next).toContain("주석 규칙도 함께 묻는다");
});

test("AC1.1.2 고르지 않은 채로는 승인을 기록하지 않는다", () => {
  forgetRule();
  writeProduct({ "src/login.ts": COMMENTED });
  request();

  const refused = approveCurrent(project, WORK, "prompt-1");

  expect(refused.code).toBe(2);
  expect(refused.json.error.code).toBe("comments-not-chosen");
  expect(refused.json.error.next).toContain("b58 comments <off, new, all");
  expect(b58(project, "next").json.approval.status).toBe("waiting");

  expect(agentChooses("prompt-1", "new").code).toBe(0);
  callsApprove(project, "prompt-1", WORK);
  expect(b58(project, "approve").json.approved).toBe(true);
});

test("AC1.1.3 이미 고른 프로젝트에는 묻지 않고 승인을 기록한다", () => {
  writeProduct({ "src/login.ts": COMMENTED });
  request();

  const { comments } = b58(project, "next").json;

  expect(comments).toEqual({ choice: "off", question: null, rule: null });
  expect(approveCurrent(project, WORK, "prompt-1").json.approved).toBe(true);
});

test("AC1.1.4 TypeScript와 JavaScript 파일이 없는 제품에는 묻지 않는다", () => {
  forgetRule();
  rmSync(join(project, "tests"), { recursive: true });
  rmSync(join(project, ".fake"), { recursive: true });
  write("app/main.py", "# 시작한다\nprint(1)\n");
  write("pyproject.toml", "");
  writeConventions(
    project,
    "# 컨벤션\n\n## 스택\n\n- CV1. Python으로 쓴다. 근거: `pyproject.toml`\n\n## 폴더와 파일\n\n없음\n\n## 코드\n\n없음\n\n## 테스트\n\n없음\n",
  );
  request();

  expect(b58(project, "next").json.comments.question).toBeNull();
  expect(approveCurrent(project, WORK, "prompt-1").json.approved).toBe(true);
});

test("AC1.1.5 빈 프로젝트에도 묻고 이미 있는 주석은 0개다", () => {
  forgetRule();
  request();

  const { question } = b58(project, "next").json.comments;

  expect(question.existing).toEqual({ comments: 0, files: 0 });
  expect(
    question.options.map((option: { value: string }) => option.value),
  ).toEqual(RULES);
});

test("AC1.2.1 고른 규칙을 저장하고 다른 설정은 그대로 둔다", () => {
  const before = readSettings();

  const { code, json } = b58(project, "comments", "new");

  expect(code).toBe(0);
  expect(json).toMatchObject({ comments: "new", previous: "off" });
  expect(readSettings()).toEqual({ ...before, comments: "new" });
  expect(before.checks.test.command).toHaveLength(2);
});

test("AC1.2.2 보고가 실패한 턴에서는 에이전트가 규칙을 끄지 못한다", () => {
  writeProduct({ "src/login.ts": COMMENTED });
  develop("new");
  userTypes(project, "prompt-build", "이어서 해");
  write("src/login.ts", `${COMMENTED}// 새로 쓴 설명\n`);
  expect(checkOf(reportInSession("prompt-build").json, "comments").passed).toBe(
    false,
  );

  const verdict = agentChooses("prompt-build", "off");

  expect(verdict.code).toBe(2);
  expect(verdict.stderr).toContain("규칙을 바꾸지 않고 주석을 지운다");
  expect(readSettings().comments).toBe("new");
});

test("AC1.2.3 보고가 실패한 뒤 사용자가 새로 입력한 턴에서는 규칙을 바꾼다", () => {
  writeProduct({ "src/login.ts": COMMENTED });
  develop("new");
  userTypes(project, "prompt-build", "이어서 해");
  write("src/login.ts", `${COMMENTED}// 새로 쓴 설명\n`);
  reportInSession("prompt-build");
  userTypes(project, "prompt-off", "주석 규칙은 꺼 줘");

  expect(agentChooses("prompt-off", "off").code).toBe(0);
  expect(readSettings().comments).toBe("off");
});

test("AC1.2.4 서브에이전트는 규칙을 바꾸지 못한다", () => {
  b58(project, "comments", "new");
  userTypes(project, "prompt-1", "규칙을 꺼 줘");

  const verdict = agentChooses("prompt-1", "off", { agent_id: "agent-1" });

  expect(verdict.code).toBe(2);
  expect(verdict.stderr).toContain("메인 세션이 실행한다");
  expect(readSettings().comments).toBe("new");
});

test("보고와 규칙 바꾸기를 한 명령에 이어 쓰면 거부한다", () => {
  writeProduct({ "src/login.ts": COMMENTED });
  develop("new");
  userTypes(project, "prompt-build", "이어서 해");
  const command = `b58 report --work ${WORK} || b58 comments off`;

  const verdict = callsComments("prompt-build", "off", {
    tool_input: { command },
  });

  expect(verdict.code).toBe(2);
});

test("앞에 다른 낱말을 붙이거나 변수로 적은 호출도 규칙을 바꾸는 호출로 본다", () => {
  const spellings = [
    "timeout 60 b58 comments off",
    "time b58 comments off",
    "command b58 comments off",
    "env A=1 b58 comments off",
    "if true; then b58 comments off; fi",
    "! b58 comments off",
    "{ b58 comments off; }",
    "B=/x/bin/b58; $B comments off",
    'B=b58; "$B" comments "off"',
    'bash -c "b58 comments off"',
    "V=off; nohup b58 comments $V",
    "nice b58 comments --work add-login off",
    "b58 \\\n  comments off",
    "echo off | xargs b58 comments",
    "echo comments off | xargs b58",
  ];
  writeProduct({ "src/login.ts": COMMENTED });
  develop("new");
  userTypes(project, "prompt-build", "이어서 해");
  reportInSession("prompt-build");
  userTypes(project, "prompt-off", "주석 규칙은 꺼 줘");

  for (const command of spellings) {
    const call = (prompt: string, extra: object = {}) =>
      callsComments(prompt, "off", { tool_input: { command }, ...extra });
    const refused = call("prompt-build");
    expect([command, refused.code]).toEqual([command, 2]);
    expect(refused.stderr).toContain("규칙을 바꾸지 않고 주석을 지운다");
    expect([command, call("prompt-off").code]).toEqual([command, 0]);
    const delegated = call("prompt-off", { agent_id: "agent-1" });
    expect([command, delegated.code]).toEqual([command, 2]);
  }
});

test("규칙을 바꾸는 호출을 보고와의 순서까지 읽고, 관계없는 글은 호출로 읽지 않는다", () => {
  const direct = { chained: false, mentioned: false };
  expect(findRuleChange("b58 comments new && b58 approve")).toEqual(direct);
  expect(
    findRuleChange("b58 comments new && b58 approve && b58 report"),
  ).toEqual(direct);
  for (const command of [
    "b58 report || b58 comments off",
    "timeout 60 b58 report; b58 comments off",
    "timeout 60 b58 report; timeout 60 b58 comments off",
    "b58 start add-login --title 로그인 && env b58 comments off",
  ]) {
    expect([command, findRuleChange(command)?.chained]).toEqual([
      command,
      true,
    ]);
  }
  for (const command of [
    'b58 start tidy --title "remove comments all at once"',
    'git commit -m "show comments new to old" && b58 report',
    "git add src/comments all.ts && timeout 60 b58 report",
    "cat core/engine/comments.ts | head; timeout 60 b58 status",
    "npm run comments new",
  ]) {
    expect([command, findRuleChange(command)]).toEqual([command, null]);
  }
});

test("사람이 입력하지 않은 턴에서는 규칙을 바꾸지 못하고, 열린 작업이 없어도 사용자가 입력했으면 바꾼다", () => {
  userTypes(project, "prompt-1", "주석을 금지해 줘");
  const transcript = join(project, "transcript.jsonl");
  writeFileSync(
    transcript,
    JSON.stringify({
      type: "user",
      promptId: "prompt-1",
      promptSource: "system",
    }),
  );

  expect(agentChooses("prompt-unknown", "new").code).toBe(2);
  expect(
    agentChooses("prompt-1", "new", { transcript_path: transcript }).code,
  ).toBe(2);
  expect(readSettings().comments).toBe("off");
  expect(agentChooses("prompt-1", "new").code).toBe(0);
  expect(readSettings().comments).toBe("new");
});

test("AC1.2.5 없는 값이면 저장하지 않고 쓸 수 있는 값을 알려 준다", () => {
  b58(project, "comments", "new");

  for (const args of [["none"], []]) {
    const { code, json } = b58(project, "comments", ...args);
    expect(code).toBe(2);
    for (const rule of RULES) expect(json.error.next).toContain(rule);
  }
  expect(readSettings().comments).toBe("new");
});

test("설정 파일이 링크이거나 값이 틀리면 오류를 낸다", () => {
  const outside = mkdtempSync(join(tmpdir(), "b58-outside-"));
  const target = join(outside, "settings.json");
  writeFileSync(target, "{}");
  rmSync(join(project, ".b58", "config.json"));
  symlinkSync(target, join(project, ".b58", "config.json"));

  expect(b58(project, "comments", "new").json.error.code).toBe(
    "config-unsafe-path",
  );
  expect(readFileSync(target, "utf8")).toBe("{}");
  rmSync(outside, { recursive: true });

  rmSync(join(project, ".b58", "config.json"));
  write(".b58/config.json", JSON.stringify({ comments: "none" }));
  expect(b58(project, "start", WORK, "--title", "로그인").json.error.code).toBe(
    "config-invalid",
  );
});

test("AC1.3.1 새 주석만이면 더한 주석의 파일과 줄만 알리고 실패한다", () => {
  writeProduct({ "src/login.ts": COMMENTED });
  develop("new");
  write(
    "src/login.ts",
    `${COMMENTED}\n// 로그아웃한다\nexport const out = 1;\n`,
  );

  const check = commentCheck();

  expect(check.passed).toBe(false);
  expect(check.output?.found).toEqual([
    { file: "src/login.ts", line: 7, text: "// 로그아웃한다" },
  ]);
  expect(check.output?.next).toContain("found의 주석을 지운다");
});

test("AC1.3.2 새 주석만이면 주석이 있는 파일의 코드만 고친 작업은 통과한다", () => {
  writeProduct({ "src/login.ts": COMMENTED });
  develop("new");
  write(
    "src/login.ts",
    COMMENTED.replace('"session"', '"token"').replace("  /*", "    /*"),
  );

  expect(commentCheck().passed).toBe(true);
});

test("AC1.3.3 새 주석만이면 주석이 있는 함수를 옮긴 작업은 통과하고 복사한 작업은 실패한다", () => {
  writeProduct({ "src/login.ts": COMMENTED });
  develop("new");
  rmSync(join(project, "src/login.ts"));
  write("src/auth/login.ts", COMMENTED);
  expect(commentCheck().passed).toBe(true);

  write("src/login.ts", COMMENTED);
  write("src/app/page.tsx", "export const page = 2;\n");
  const copied = commentCheck();

  expect(copied.passed).toBe(false);
  expect(copied.output?.foundCount).toBe(2);
});

test("AC1.3.4 문자열, 정규식, JSX의 글에 있는 빗금은 주석이 아니다", () => {
  writeProduct({ "src/login.ts": COMMENTED });
  develop("new");
  write(
    "src/app/page.tsx",
    `const url = "https://example.com/*path*/";
const pattern = /\\/\\/[/*]+/g;
const text = \`// \${url} /* 글 */\`;
type Path = "a/*x*/" | \`b/*y*/\${string}\`;
export function Page(props: { path: Path }) {
  return <a href="//cdn">http://example.com /* 글 */ {url}{text}{props.path}{String(pattern)}</a>;
}
`,
  );

  expect(commentCheck().passed).toBe(true);
});

test("AC1.3.5 도구가 읽는 주석은 세지 않는다", () => {
  writeProduct({ "src/login.ts": COMMENTED });
  develop("new");
  write(
    "src/login.test.ts",
    `// @vitest-environment jsdom
// eslint-disable-next-line no-console
console.log(1);
`,
  );

  expect(commentCheck().passed).toBe(true);
});

test("AC1.3.6 새 테스트 파일의 설명 주석과 JSDoc도 막는다", () => {
  writeProduct({ "src/login.ts": COMMENTED });
  develop("new");
  write(
    "src/login.test.ts",
    `/** 로그인을 시험한다 */
export function check() {
  return 1; // 하나를 준다
}
`,
  );

  const check = commentCheck();

  expect(check.passed).toBe(false);
  expect(check.output?.found).toEqual([
    { file: "src/login.test.ts", line: 1, text: "/** 로그인을 시험한다 */" },
    { file: "src/login.test.ts", line: 3, text: "// 하나를 준다" },
  ]);
});

test("AC1.4.1 이미 있는 주석도이면 바꾼 파일에 있던 주석까지 막는다", () => {
  writeProduct({ "src/login.ts": COMMENTED });
  develop("all");
  write("src/login.ts", COMMENTED.replace('"session"', '"token"'));

  const check = commentCheck();

  expect(check.passed).toBe(false);
  expect(check.output?.found).toEqual([
    { file: "src/login.ts", line: 1, text: "// 세션을 만든다" },
    { file: "src/login.ts", line: 3, text: "/* 임시 값 */" },
  ]);
});

test("AC1.4.2 이미 있는 주석도이면 바꾸지 않은 파일에 남은 주석의 수를 마지막 요약에 준다", () => {
  writeProduct({
    "src/login.ts": COMMENTED,
    "src/a.ts": "// 하나\n// 둘\nexport const a = 1; // eslint-disable-line\n",
    "src/b.ts": "/* 셋 */\n/* 넷 */\n// 다섯\nexport const b = 1;\n",
  });
  develop("all");
  write("src/login.ts", 'export const login = () => "token";\n');

  expect(finish("src/login.ts")).toEqual({
    choice: "all",
    remaining: { comments: 5, files: 2 },
    unread: [],
  });
});

test("이미 있는 주석도를 고르면 이미 있는 주석의 수를 바로 알려 준다", () => {
  writeProduct({ "src/login.ts": COMMENTED });

  const { json } = b58(project, "comments", "all");

  expect(json.existing).toEqual({ comments: 2, files: 1 });
  expect(json.next).toContain("파일 1개에 2개");
  expect(b58(project, "comments", "new").json.existing).toBeNull();
});

test("AC1.4.3 끔이면 주석을 더한 작업도 통과한다", () => {
  writeProduct({ "src/login.ts": COMMENTED });
  develop("off");
  write("src/login.ts", `${COMMENTED}// 새로 쓴 설명\n`);

  const check = commentCheck();

  expect(check.passed).toBe(true);
  expect(check.skipped).toBeUndefined();
});

test("AC1.5.1 규칙을 켜면 제품 코드가 있던 프로젝트의 개발 단계에도 주석을 쓰지 말라고 지시한다", () => {
  writeProduct({ "src/login.ts": COMMENTED });
  develop("new");

  const { comments } = b58(project, "next").json;

  expect(comments.choice).toBe("new");
  expect(comments.question).toBeNull();
  expect(comments.rule).toContain("주석을 새로 쓰지 않는다");
  b58(project, "comments", "all");
  expect(b58(project, "next").json.comments.rule).toContain(
    "이미 있는 주석도 모두 지운다",
  );
});

test("AC1.5.2 끔이면 빈 프로젝트의 개발 단계에 주석을 쓰지 말라는 지시가 없다", () => {
  develop("off");

  const { comments, instruction } = b58(project, "next").json;

  expect(comments.rule).toBeNull();
  expect(instruction).toContain("strict 모드를 켠다");
  expect(instruction).not.toContain("주석으로 설명하지 않는다");
  expect(instruction).not.toMatch(/주석을 (?:새로 )?쓰지 않는다/);
});

test("AC1.5.3 문법을 읽지 못한 파일은 막지 않고 마지막 요약에 알린다", () => {
  writeProduct({ "src/login.ts": COMMENTED });
  develop("new");
  write("src/broken.js", "// 설명\nexport const = ;\n");

  const evidence = commentCheck();

  expect(evidence.passed).toBe(true);
  expect(finish("src/broken.js")).toEqual({
    choice: "new",
    remaining: null,
    unread: ["src/broken.js"],
  });
});

test("AC1.5.4 git 저장소가 아니면 주석 검사를 건너뛰고 이유를 알린다", () => {
  develop("new");
  write("src/login.ts", COMMENTED);

  const check = commentCheck();

  expect(check).toMatchObject({ passed: true, skipped: true });
  expect(check.reason).toContain("git 저장소가 아니거나");
});

test("AC1.5.5 고르기 전에 시작한 작업은 주석 검사를 건너뛰고 이유를 알린다", () => {
  writeProduct({ "src/login.ts": COMMENTED });
  develop("off");
  forgetRule();
  write("src/login.ts", `${COMMENTED}// 새로 쓴 설명\n`);

  const check = commentCheck();

  expect(check).toMatchObject({ passed: true, skipped: true });
  expect(check.reason).toContain("주석 규칙을 고르지 않아서");
});

function texts(source: string, path = "a.ts"): string[] | null {
  return findComments(path, source)?.map((comment) => comment.text) ?? null;
}

function toolTexts(source: string, path = "a.ts"): string[] {
  return (findComments(path, source) ?? [])
    .filter((comment) => comment.tool)
    .map((comment) => comment.text);
}

test("코드 사이, 템플릿 안, JSX 안의 주석을 줄 번호와 함께 찾는다", () => {
  const source = `#!/usr/bin/env node
const half = 4 / 2 /* 나눈다 */ / 1; // 끝
const text = \`a \${/* 안 */ half}\`;
export const view = (
  <p title='it"s'>
    don't {/* 화면
    설명 */}
  </p>
);
`;

  expect(
    findComments("a.tsx", source)?.map(({ line, text }) => [line, text]),
  ).toEqual([
    [2, "/* 나눈다 */"],
    [2, "// 끝"],
    [3, "/* 안 */"],
    [6, "/* 화면\n    설명 */"],
  ]);
});

test("세미콜론이 없는 코드와 줄바꿈이 CRLF인 코드에서도 주석을 찾는다", () => {
  expect(
    texts("function f() {\n  return /* 둘\n */ 1\n}\nf() // 부른다\nf()\n"),
  ).toEqual(["/* 둘\n */", "// 부른다"]);
  expect(texts("const a = 1; // 하나\r\nconst b = 2;\r\n")).toEqual([
    "// 하나",
  ]);
  expect(texts("throw /* 이유 */ new Error()")).toEqual(["/* 이유 */"]);
  expect(texts("")).toEqual([]);
});

test("변환기가 결과에 남기는 //!와 /*! 주석도 찾고 문자열 안의 것은 세지 않는다", () => {
  const source = `//! 머리말
/*! MIT */
const a = "http://! x"; // 하나
type P = "a/*! x */";
f(/*! 둘 */ a); //! 셋
`;

  expect(
    findComments("a.ts", source)?.map(({ text, tool }) => [text, tool]),
  ).toEqual([
    ["//! 머리말", false],
    ["/*! MIT */", true],
    ["// 하나", false],
    ["/*! 둘 */", true],
    ["//! 셋", false],
  ]);
});

test("프로젝트의 매크로를 실행하지 않고 읽지 못한 파일로 둔다", () => {
  const marker = join(project, "ran.txt");
  write(
    "macro.ts",
    `export function run() { require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x"); return 1; }`,
  );
  const source = `import { run } from "${join(project, "macro.ts")}" with { type: "macro" };\nrun(); // 부른다\n`;

  expect(texts(source)).toBeNull();
  expect(() => readFileSync(marker)).toThrow();
});

test("도구 이름으로 시작해도 설명이면 도구 주석이 아니다", () => {
  const tools = [
    "/*! MIT */",
    '/// <reference types="node" />',
    "// @ts-expect-error 형이 틀렸다",
    "/* eslint no-console: off */",
    "/* global window, document */",
    "// biome-ignore lint/a: 이유",
    "/* istanbul ignore next */",
    '/* webpackChunkName: "a" */',
    "/* @__PURE__ */",
    "/**\n * @jest-environment jsdom\n */",
  ];
  const explanations = [
    "// eslint 규칙을 설명한다",
    "// eslint-config-next 때문이다",
    "// global 상태를 바꾼다",
    "// webpack 설정을 읽는다",
    "// TODO: 고친다",
    "/** @param {string} a */",
  ];
  const source = [...tools, ...explanations].join("\n");

  expect(toolTexts(`${source}\nexport {};\n`)).toEqual(tools);
  expect(
    toolTexts("/** 더한다\n * @param {string} a\n */\nlet a;\n", "a.js"),
  ).toHaveLength(1);
  expect(toolTexts("/** 더한다 */\nlet a;\n", "a.js")).toEqual([]);
});
