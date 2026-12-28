import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { APP_SCRIPT } from "../core/engine/app-cli.ts";
import { checkCriteriaTests, planCommand } from "../core/engine/checks.ts";
import { loadChecks, type CommandCheck } from "../core/engine/definitions.ts";
import type { Criterion } from "../core/engine/spec.ts";
import {
  approveCurrent,
  b58,
  callsReport,
  checkOf,
  hook,
  LOGIN_TESTS,
  makeEmptyProject,
  makeProject,
  REQUIREMENTS,
  requestApproval,
  run,
  RUN_STORIES,
  startDeveloping,
  STORIES,
  userTypes,
  verifierStops,
  writeSpec,
} from "./helpers.ts";

const WORK = "add-timer";

const TIMER = `# 타이머

크기: 작음

## 목적

사용자는 터미널에서 25분 집중 타이머를 시작해서 남은 시간을 보려고 한다.

## 용어

없음

## 요구사항

### 기능 요구사항

- FR1. 사용자가 timer start 명령을 실행하면, 시스템은 "25:00"을 출력한다. [요청]
  - Given 타이머가 멈춰 있다
  - When 사용자가 timer start 명령을 실행한다
  - Then 시스템은 "25:00"을 출력한다
  - 판정 방법: 실행 확인
- FR2. 사용자가 timer status 명령을 실행하면, 시스템은 남은 시간을 출력한다. [요청]
  - Given 타이머가 돌고 있다
  - When 사용자가 timer status 명령을 실행한다
  - Then 시스템은 남은 시간을 "분:초" 형식으로 출력한다
  - 판정 방법: 실행 확인
- FR3. 남은 시간이 0초가 되면, 시스템은 알림음을 재생한다. [요청, D1]
  - Given 타이머가 돌고 있다
  - When 남은 시간이 0초가 된다
  - Then 사용자가 알림음을 듣는다
  - 판정 방법: 사용자 확인

### 비기능 요구사항

없음

## 범위 밖

- 휴식 타이머

## 바뀌는 곳

- 입구: 없음
- 데이터: 없음
- 의존성: 없음

## 결정

- D1. 알림음은 운영체제의 기본 알림음을 쓴다.
  - 이유: 소리 파일을 따로 두지 않는다.
  - 근거: 시작값
  - 버린 선택지: 직접 만든 소리. 소리 파일을 저장소에 두어야 한다.

## 가정

없음

## 미정

없음
`;

const TIMER_WITHOUT_RUN = TIMER.replaceAll(
  "판정 방법: 실행 확인",
  "판정 방법: 사용자 확인",
);

const TIMER_VERDICT = `판정: 통과
작업: ${WORK}

기준
- **FR1**: 통과. \`timer start\`를 실행하고 "25:00"이 출력된 것을 봤다
- FR2： 확인 못 함. 타이머를 1초 넘게 돌릴 수단이 없다

문제
- 없음

범위 밖 변경
- \`README.md\`의 설치 문장을 고쳤다
`;

let project = "";

type Event = { type: string; [key: string]: unknown };

function events(work = WORK, root = project): Event[] {
  const file = join(root, ".b58", "work", work, "events.jsonl");
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

function types(work = WORK): string[] {
  return events(work).map((event) => event.type);
}

// 문서의 요약을 쓰지 않던 이전 버전의 엔진이 남긴 기록처럼 만든다.
function dropSnapshots(type: string): void {
  const file = join(project, ".b58", "work", WORK, "events.jsonl");
  const old = events().map((event) => {
    if (event.type !== type) return event;
    const written: Record<string, unknown> = { ...event };
    delete written.snapshot;
    return written;
  });
  writeFileSync(
    file,
    `${old.map((event) => JSON.stringify(event)).join("\n")}\n`,
  );
}

function requestCount(): number {
  return types().filter((type) => type === "approval-requested").length;
}

function git(...args: string[]) {
  const result = spawnSync(
    "git",
    [
      "-c",
      "user.name=b58",
      "-c",
      "user.email=b58@example.com",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd: project, encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

function approveTimer(requirements = TIMER) {
  requestApproval(project, WORK, "타이머", requirements, null);
  approveCurrent(project, WORK, "prompt-timer");
  return b58(project, "report", "--work", WORK);
}

function command(id: string): CommandCheck {
  const check = loadChecks().get(id);
  if (check === undefined || "builtin" in check) {
    throw new Error(`명령 검사가 아니다: ${id}`);
  }
  return check;
}

function automated(...ids: string[]): Criterion[] {
  return ids.map((id) => ({
    id,
    requirements: [id],
    method: "자동 테스트",
    given: [],
    when: [],
    then: [],
  }));
}

function write(path: string, content: string): void {
  mkdirSync(join(project, path, ".."), { recursive: true });
  writeFileSync(join(project, path), content);
}

beforeEach(() => {
  project = makeEmptyProject();
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

test("검사 명령이 없는 빈 프로젝트도 요구사항 승인부터 작업 끝까지 간다", () => {
  const approved = approveTimer();
  const directive = b58(project, "next").json;

  expect(approved.json.nextStage).toBe("10-develop");
  expect(checkOf(directive, "lint")).toEqual({
    id: "lint",
    title: "lint",
    command: null,
    skipped: true,
    reason: "tools/lint.mjs 파일이 없다. package.json에 scripts.lint가 없다.",
  });
  expect(checkOf(directive, "test").reason).toBe(
    "package.json에 scripts.test가 없다.",
  );

  const developed = b58(project, "report");

  expect(developed.code).toBe(0);
  expect(developed.json.nextStage).toBe("11-verify");
  expect(checkOf(developed.json, "typecheck")).toMatchObject({
    passed: true,
    exitCode: null,
    skipped: true,
    reason: "package.json에 scripts.typecheck가 없다.",
  });
  expect(checkOf(developed.json, "criteria-tests")).toMatchObject({
    passed: true,
  });
  expect(checkOf(developed.json, "criteria-tests").skipped).toBeUndefined();
  expect(b58(project, "next").json.verification).toEqual({
    needed: true,
    recorded: null,
    appCli: {
      web: false,
      reason: "package.json이 없다.",
      script: null,
      playwright: false,
      next: "웹 프로젝트가 아니어서 검증 CLI를 쓰지 않는다.",
    },
  });

  verifierStops(project, TIMER_VERDICT);
  const verifiedStage = b58(project, "report");
  const verified = b58(project, "report");

  expect(verifiedStage.code).toBe(0);
  expect(verifiedStage.json.nextStage).toBe("12-features");
  expect(verified.code).toBe(0);
  expect(verified.json.nextStage).toBeNull();
  expect(verified.json.summary).toEqual({
    purpose:
      "사용자는 터미널에서 25분 집중 타이머를 시작해서 남은 시간을 보려고 한다.",
    tested: [],
    verified: [
      {
        id: "FR1",
        note: 'timer start를 실행하고 "25:00"이 출력된 것을 봤다',
      },
    ],
    unverified: [{ id: "FR2", note: "타이머를 1초 넘게 돌릴 수단이 없다" }],
    userChecks: [{ id: "FR3", then: ["사용자가 알림음을 듣는다"] }],
    skippedChecks: [
      {
        id: "lint",
        reason:
          "tools/lint.mjs 파일이 없다. package.json에 scripts.lint가 없다.",
      },
      { id: "typecheck", reason: "package.json에 scripts.typecheck가 없다." },
      { id: "test", reason: "package.json에 scripts.test가 없다." },
    ],
    outOfScope: ["README.md의 설치 문장을 고쳤다"],
    weakDecisions: [
      { id: "D1", text: "알림음은 운영체제의 기본 알림음을 쓴다." },
    ],
    design: {
      status: "skipped",
      skipped: expect.stringContaining("설계의 네 조건에 걸리지 않았다"),
      reopened: [],
    },
    comments: { choice: "off", remaining: null, unread: [] },
    changedFiles: null,
    changedBeforeStart: null,
    mergedSinceStart: null,
    featureMaps: null,
    outsideAdded: null,
  });
  const done = b58(project, "next", "--work", WORK).json;
  expect(done.done).toBe(true);
  expect(done.summary).toEqual(verified.json.summary);
});

function verdictWith(problem: string): string {
  return TIMER_VERDICT.replace("판정: 통과", "판정: 문제 있음").replace(
    "문제\n- 없음",
    `문제\n- ${problem}\n  1. timer start를 실행한다`,
  );
}

test("brief는 이 작업의 앞 판정에서 나온 문제를 기록 순서대로 준다", () => {
  approveTimer();
  b58(project, "report");
  verifierStops(project, verdictWith("자정이 지나면 남은 시간이 그대로다"));
  b58(project, "report");
  verifierStops(project, verdictWith("알림음이 두 번 울린다"));
  b58(project, "report");

  const { json } = b58(project, "brief", "--work", WORK);

  expect(json.earlierProblems).toEqual([
    "자정이 지나면 남은 시간이 그대로다\n1. timer start를 실행한다",
    "알림음이 두 번 울린다\n1. timer start를 실행한다",
  ]);
  expect(events().filter((e) => e.type === "verification-recorded")).toEqual([
    expect.objectContaining({
      problems: [
        "자정이 지나면 남은 시간이 그대로다\n1. timer start를 실행한다",
      ],
    }),
    expect.objectContaining({
      problems: ["알림음이 두 번 울린다\n1. timer start를 실행한다"],
    }),
  ]);
});

test("통과 판정만 있으면 brief의 앞 판정의 문제는 빈 목록이다", () => {
  approveTimer();
  b58(project, "report");
  verifierStops(project, TIMER_VERDICT);

  const { json } = b58(project, "brief", "--work", WORK);

  expect(json.earlierProblems).toEqual([]);
});

test("문제를 기록하지 않은 예전 판정은 문제가 없는 것으로 읽는다", () => {
  approveTimer();
  b58(project, "report");
  verifierStops(project, verdictWith("자정이 지나면 남은 시간이 그대로다"));
  const file = join(project, ".b58", "work", WORK, "events.jsonl");
  const old = events().map((event) => {
    const written: Record<string, unknown> = { ...event };
    delete written.problems;
    return written;
  });
  writeFileSync(
    file,
    `${old.map((event) => JSON.stringify(event)).join("\n")}\n`,
  );

  const briefed = b58(project, "brief", "--work", WORK);
  const reported = b58(project, "report");

  expect(briefed.code).toBe(0);
  expect(briefed.json.earlierProblems).toEqual([]);
  expect(checkOf(reported.json, "verification").output?.verdict).toBe("issues");
});

test("실행 확인 기준이 없으면 검증 단계는 검증 에이전트 없이 통과한다", () => {
  approveTimer(TIMER_WITHOUT_RUN);
  b58(project, "report");

  const directive = b58(project, "next").json;
  const { code, json } = b58(project, "report");
  const finished = b58(project, "report").json;

  expect(directive.verification.needed).toBe(false);
  expect(code).toBe(0);
  expect(json.nextStage).toBe("12-features");
  expect(checkOf(json, "verification")).toMatchObject({
    passed: true,
    skipped: true,
    reason:
      "판정 방법이 실행 확인인 기준이 없다. 검증 에이전트의 판정 없이 통과했다.",
  });
  expect(finished.nextStage).toBeNull();
  expect(finished.summary.verified).toEqual([]);
  expect(
    finished.summary.skippedChecks.map((c: { id: string }) => c.id),
  ).toEqual(["lint", "typecheck", "test", "verification"]);
  expect(types()).not.toContain("verification-recorded");
});

test("검증 단계의 next는 웹 프로젝트의 검증 CLI가 준비됐는지 알려 준다", () => {
  // 작업을 시작하기 전부터 있던 의존성이다. 작업 중에 더하면 "바뀌는 곳"과 대조하는 검사가 실패한다.
  const web = { dependencies: { react: "^19.0.0" } };
  write("package.json", `${JSON.stringify(web, null, 2)}\n`);
  approveTimer();
  b58(project, "report");
  const appCli = () => b58(project, "next").json.verification.appCli;

  expect(appCli()).toEqual({
    web: true,
    reason: null,
    script: null,
    playwright: false,
    next: "b58 init을 실행해서 검증 CLI를 설치한다.",
  });

  b58(project, "init");

  expect(appCli()).toMatchObject({
    script: APP_SCRIPT,
    playwright: false,
    next: "npm i -D playwright로 playwright를 설치한 뒤 npm run app -- doctor를 실행한다.",
  });

  const installed = JSON.parse(
    readFileSync(join(project, "package.json"), "utf8"),
  );
  installed.devDependencies = { playwright: "^1.65.0" };
  write("package.json", JSON.stringify(installed));

  expect(appCli()).toMatchObject({
    playwright: true,
    next: "npm run app -- doctor를 실행한다.",
  });
});

test("실행 확인 기준이 없어도 검증 에이전트가 찾은 문제는 통과시키지 않는다", () => {
  approveTimer(TIMER_WITHOUT_RUN);
  b58(project, "report");

  verifierStops(project, "판정: 문제 있음\n\n문제\n- 타이머가 시작하지 않는다");
  const { code, json } = b58(project, "report");

  expect(code).toBe(1);
  expect(checkOf(json, "verification").output?.verdict).toBe("issues");
});

test("package.json에 scripts.test가 있으면 잠금 파일의 패키지 관리자로 실행한다", () => {
  write("bun.lock", "");
  write("tests/login.test.ts", LOGIN_TESTS);
  write("package.json", JSON.stringify({ scripts: { test: "exit 3" } }));
  startDeveloping(project);

  const directive = b58(project, "next").json;
  const failed = b58(project, "report");
  write(
    "package.json",
    JSON.stringify({ scripts: { test: "echo ran > test-ran.txt" } }),
  );
  const passed = b58(project, "report");

  expect(checkOf(directive, "test")).toEqual({
    id: "test",
    title: "테스트",
    command: ["bun", "run", "test"],
  });
  expect(failed.code).toBe(1);
  expect(checkOf(failed.json, "test")).toMatchObject({
    passed: false,
    exitCode: 3,
  });
  expect(passed.code).toBe(0);
  expect(readFileSync(join(project, "test-ran.txt"), "utf8").trim()).toBe(
    "ran",
  );
  expect(checkOf(passed.json, "test").skipped).toBeUndefined();

  expect(b58(project, "report").json.nextStage).toBe("12-features");
  const finished = b58(project, "report");

  expect(finished.json.nextStage).toBeNull();
  expect(finished.json.summary.tested).toEqual(["AC1.1.1", "AC1.1.2"]);
  expect(finished.json.summary.userChecks).toEqual([]);
});

test("자동 테스트 기준이 있는데 테스트 명령이 없으면 테스트 검사가 실패한다", () => {
  write("tests/login.test.ts", LOGIN_TESTS);
  startDeveloping(project);

  const directive = b58(project, "next").json;
  const { code, json } = b58(project, "report");
  const message =
    "자동 테스트로 확인하는 기준이 있는데 테스트 명령이 없다. package.json의 scripts.test를 만든다.";

  expect(checkOf(directive, "test")).toEqual({
    id: "test",
    title: "테스트",
    command: null,
    skipped: false,
    reason: message,
  });
  expect(code).toBe(1);
  expect(checkOf(json, "test")).toMatchObject({
    passed: false,
    output: { reason: message },
  });
  expect(checkOf(json, "lint").passed).toBe(true);
});

test("검사 명령은 설정 파일, 정의의 detect 순서로 정한다", () => {
  const lint = command("lint");
  const plan = () => planCommand(project, lint, false);

  write("package.json", JSON.stringify({ scripts: { lint: "eslint ." } }));
  expect(plan().command).toEqual(["npm", "run", "lint"]);
  write("tools/lint.mjs", "");
  expect(plan().command).toEqual(["node", "tools/lint.mjs", "--json"]);
  expect(
    planCommand(project, { ...lint, command: ["make", "lint"] }, false),
  ).toEqual({ id: "lint", title: "lint", command: ["make", "lint"] });
});

test("패키지 관리자는 잠금 파일로 정한다", () => {
  const typecheck = command("typecheck");
  write("package.json", JSON.stringify({ scripts: { typecheck: "tsc" } }));
  const managers: [string, string][] = [
    ["bun.lock", "bun"],
    ["bun.lockb", "bun"],
    ["pnpm-lock.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
  ];

  expect(planCommand(project, typecheck, false).command).toEqual([
    "npm",
    "run",
    "typecheck",
  ]);
  for (const [lock, manager] of managers) {
    write(lock, "");
    expect(planCommand(project, typecheck, false).command).toEqual([
      manager,
      "run",
      "typecheck",
    ]);
    rmSync(join(project, lock));
  }
  write("package.json", JSON.stringify({ scripts: { typecheck: "" } }));
  expect(planCommand(project, typecheck, false)).toMatchObject({
    command: null,
    skipped: true,
  });
});

test("자동 테스트 기준마다 그 ID를 쓴 테스트 파일이 있어야 한다", () => {
  const project2 = makeProject();
  try {
    writeFileSync(
      join(project2, "tests", "login.test.ts"),
      'test("AC1.1.1 맞는 비밀번호", () => {});\n',
    );
    startDeveloping(project2);

    const { code, json } = b58(project2, "report");

    expect(code).toBe(1);
    const linked = checkOf(json, "criteria-tests");
    expect(linked.passed).toBe(false);
    expect(linked.output?.problems).toEqual([
      "AC1.1.2를 이름에 쓴 테스트가 없다.",
    ]);
    const evidence = JSON.parse(
      readFileSync(join(project2, String(linked.evidence)), "utf8"),
    );
    expect(evidence.found).toEqual({
      "AC1.1.1": ["tests/login.test.ts"],
      "AC1.1.2": [],
    });
  } finally {
    rmSync(project2, { recursive: true, force: true });
  }
});

test("기준의 ID는 경계를 지켜서 찾는다", () => {
  write("tests/a.test.ts", "AC1.1.10 FR10 NFR1 AC1.1.1.2 xFR2");
  write("src/b.spec.ts", "test_FR3_works");
  write("src/c.test.tsx", "FR4: 통과");

  const run = checkCriteriaTests(
    project,
    "criteria-tests",
    automated("AC1.1.1", "FR1", "FR2", "FR3", "FR4"),
    null,
  );

  expect(run.missing).toEqual(["AC1.1.1", "FR1", "FR2"]);
  expect(run.problems).toEqual([
    "AC1.1.1을 이름에 쓴 테스트가 없다.",
    "FR1을 이름에 쓴 테스트가 없다.",
    "FR2를 이름에 쓴 테스트가 없다.",
  ]);
});

test("테스트 파일은 테스트 폴더나 이름으로 정하고 정해진 폴더는 빼고 찾는다", () => {
  const files: [string, boolean][] = [
    ["src/__tests__/one.ts", true],
    ["e2e/flow.ts", true],
    ["packages/app/test/unit.js", true],
    ["src/login.spec.ts", true],
    ["src/login.ts", false],
    ["docs/tests/a.test.ts", false],
    ["node_modules/x/tests/a.test.ts", false],
    ["packages/app/node_modules/y.test.ts", false],
    ["dist/a.test.js", false],
    ["build/a.test.js", false],
    [".next/a.test.js", false],
    ["coverage/a.test.js", false],
    [".claude/a.test.md", false],
    [".b58/a.test.json", false],
  ];
  files.forEach(([path], index) => write(path, `FR${index + 1}`));

  const run = checkCriteriaTests(
    project,
    "criteria-tests",
    automated(...files.map((_, index) => `FR${index + 1}`)),
    null,
  );

  const found = files.filter(([, counted]) => counted).map(([path]) => path);
  expect(Object.values(run.found).flat().sort()).toEqual(found.sort());
  expect(run.testFiles).toBe(found.length);
});

test("자동 테스트 기준이 없으면 기준과 이 작업에서 바뀐 테스트의 연결 검사는 통과한다", () => {
  const run = checkCriteriaTests(project, "criteria-tests", [], null);

  expect(run.passed).toBe(true);
  expect(run.reason).toContain("기준이 없다");
});

test("개발 단계에서 문서가 바뀌면 형식 검사만 하고 승인을 다시 받는다", () => {
  const developer = makeProject();
  const stops = () =>
    hook(developer, "stop", {
      session_id: "session-spec",
      stop_hook_active: false,
      background_tasks: [],
    });
  try {
    startDeveloping(developer);
    const changed = REQUIREMENTS.replace(
      "- 소셜 로그인",
      "- 소셜 로그인\n- 가입",
    );
    writeSpec(developer, "add-login", changed);
    writeFileSync(join(developer, "lint-fails"), "");

    const reported = b58(developer, "report");

    expect(reported.code).toBe(0);
    expect(reported.json.passed).toBe(false);
    expect(reported.json.waitingFor).toBe("approval");
    expect(reported.json.review.documents).toHaveLength(2);
    expect(reported.json.checks.map((c: { id: string }) => c.id)).toEqual([
      "spec-format",
      "conventions",
      "design-format",
      "approval",
    ]);
    const approval = checkOf(reported.json, "approval");
    expect(approval.output?.status).toBe("changed");
    expect(approval.output?.reason).toContain(
      "검사 declared-changes, comments, lint, typecheck, test, criteria-tests를 실행하지 않았다",
    );
    expect(reported.json.next).toContain("review.changes");
    expect(reported.json.review.changes).toEqual({
      base: "approved",
      purpose: null,
      added: [],
      changed: [],
      removed: [],
      outOfScope: { added: ["가입"], removed: [] },
      terms: { added: [], removed: [] },
      declared: null,
      unlisted: false,
      documents: ["docs/work/add-login/requirements.md"],
    });
    const requested = events("add-login", developer).at(-1);
    expect(requested).toMatchObject({
      type: "approval-requested",
      stage: "10-develop",
    });
    expect(b58(developer, "next").json.approval.status).toBe("waiting");
    expect(stops().stdout).toBe("");

    approveCurrent(developer, "add-login", "prompt-change");
    const afterApproval = b58(developer, "report");

    expect(afterApproval.code).toBe(1);
    expect(checkOf(afterApproval.json, "approval").passed).toBe(true);
    expect(checkOf(afterApproval.json, "lint").passed).toBe(false);
    expect(afterApproval.json.next).toBe(
      "검사 lint의 출력이 알려 준 문제를 고친다. 그 뒤에 b58 report를 다시 실행한다.",
    );
    expect(JSON.parse(stops().stdout).decision).toBe("block");

    rmSync(join(developer, "lint-fails"));
    expect(b58(developer, "report").json.nextStage).toBe("11-verify");
  } finally {
    rmSync(developer, { recursive: true, force: true });
  }
});

test("바뀐 문서가 형식 검사를 통과하지 못하면 승인을 요청하지 않는다", () => {
  const developer = makeProject();
  try {
    startDeveloping(developer);
    writeSpec(
      developer,
      "add-login",
      REQUIREMENTS.replace("## 미정", "## 메모"),
    );

    const { code, json } = b58(developer, "report");

    expect(code).toBe(1);
    expect(json.waitingFor).toBeNull();
    expect(checkOf(json, "spec-format").passed).toBe(false);
    expect(checkOf(json, "approval").output?.reason).toContain(
      "승인 요청을 기록하지 않았다",
    );
  } finally {
    rmSync(developer, { recursive: true, force: true });
  }
});

test("검증 단계에서 문서가 바뀌면 판정을 버리고 승인 뒤에 판정을 새로 받는다", () => {
  const verifier = makeProject();
  try {
    startDeveloping(verifier, "add-login", "로그인", REQUIREMENTS, RUN_STORIES);
    b58(verifier, "report");
    verifierStops(verifier, "판정: 통과\n- AC1.1.2: 통과. 확인했다");
    const changed = REQUIREMENTS.replace(
      "- 소셜 로그인",
      "- 소셜 로그인\n- 가입",
    );
    writeSpec(verifier, "add-login", changed, RUN_STORIES);

    const waiting = b58(verifier, "report");
    b58(verifier, "report");
    approveCurrent(verifier, "add-login", "prompt-change");
    const afterApproval = b58(verifier, "report");

    expect(waiting.json.waitingFor).toBe("approval");
    const verification = checkOf(afterApproval.json, "verification");
    expect(verification.output?.verdict).toBeNull();
    expect(verification.output?.next).toContain("한 번만 넘기고");
  } finally {
    rmSync(verifier, { recursive: true, force: true });
  }
});

const FR2_BEFORE =
  "- FR2. 사용자가 timer status 명령을 실행하면, 시스템은 남은 시간을 출력한다. [요청]";
const FR2_AFTER =
  '- FR2. 사용자가 timer status 명령을 실행하면, 시스템은 남은 시간을 "분:초" 형식으로 출력한다. [요청, D2]';
const D2 = `- D2. 남은 시간은 "분:초" 형식으로 출력한다.
  - 이유: 25분을 초로 쓰면 1500이 되어 읽기 어렵다.
  - 근거: 목적
  - 버린 선택지: 초 단위의 숫자. 사용자가 분으로 바꿔 읽는다.`;
const TIMER_WITH_D2 = TIMER.replace(FR2_BEFORE, FR2_AFTER).replace(
  "\n\n## 가정",
  `\n${D2}\n\n## 가정`,
);

test("개발 단계에서 요구사항을 고치고 결정을 더하면 review.changes에 바뀐 것만 나온다", () => {
  approveTimer();
  const approved = events().find((event) => event.type === "stage-approved");
  expect(approved?.snapshot).toMatchObject({
    requirements: [
      { id: "FR1", sources: ["요청"] },
      { id: "FR2", sources: ["요청"] },
      { id: "FR3", sources: ["요청", "D1"] },
    ],
    decisions: [{ id: "D1" }],
    outOfScope: ["휴식 타이머"],
  });
  writeSpec(project, WORK, TIMER_WITH_D2, null);

  const { code, json } = b58(project, "report");

  expect(code).toBe(0);
  expect(json.waitingFor).toBe("approval");
  expect(json.next).toContain("review.changes");
  expect(json.review.changesReason).toBeNull();
  expect(json.review.changes).toEqual({
    base: "approved",
    purpose: null,
    added: [
      {
        kind: "decisions",
        id: "D2",
        after: {
          id: "D2",
          text: '남은 시간은 "분:초" 형식으로 출력한다.',
          reason: "25분을 초로 쓰면 1500이 되어 읽기 어렵다.",
          basis: "목적",
          rejected: "초 단위의 숫자. 사용자가 분으로 바꿔 읽는다.",
        },
      },
    ],
    changed: [
      {
        kind: "requirements",
        id: "FR2",
        before: {
          id: "FR2",
          text: "사용자가 timer status 명령을 실행하면, 시스템은 남은 시간을 출력한다.",
          sources: ["요청"],
        },
        after: {
          id: "FR2",
          text: '사용자가 timer status 명령을 실행하면, 시스템은 남은 시간을 "분:초" 형식으로 출력한다.',
          sources: ["요청", "D2"],
        },
      },
    ],
    removed: [],
    outOfScope: { added: [], removed: [] },
    terms: { added: [], removed: [] },
    declared: null,
    unlisted: false,
    documents: ["docs/work/add-timer/requirements.md"],
  });

  // 다시 승인하면 그때의 문서가 다음 비교의 기준이 된다.
  approveCurrent(project, WORK, "prompt-change");
  expect(b58(project, "report").json.nextStage).toBe("11-verify");
  writeSpec(
    project,
    WORK,
    TIMER_WITH_D2.replace("- 휴식 타이머", "- 휴식 타이머\n- 알림음 끄기"),
    null,
  );
  const again = b58(project, "report");

  expect(again.json.waitingFor).toBe("approval");
  expect(again.json.review.changes).toMatchObject({
    added: [],
    changed: [],
    removed: [],
    outOfScope: { added: ["알림음 끄기"], removed: [] },
  });
});

test("지운 항목은 removed에, 바뀐 기준과 목적은 종류와 함께 나온다", () => {
  approveTimer();
  const changed = TIMER.replace(/- FR3\.[\s\S]*?판정 방법: 사용자 확인\n/, "")
    .replace(
      '  - Then 시스템은 "25:00"을 출력한다',
      '  - Then 시스템은 "25:00"과 "집중"을 출력한다',
    )
    .replace("남은 시간을 보려고 한다.", "남은 시간을 확인하려고 한다.")
    .replace("- 휴식 타이머", "- 알림음 끄기");
  writeSpec(project, WORK, changed, null);

  const { json } = b58(project, "report");

  expect(json.waitingFor).toBe("approval");
  expect(json.review.changes).toEqual({
    base: "approved",
    purpose: {
      before:
        "사용자는 터미널에서 25분 집중 타이머를 시작해서 남은 시간을 보려고 한다.",
      after:
        "사용자는 터미널에서 25분 집중 타이머를 시작해서 남은 시간을 확인하려고 한다.",
    },
    added: [],
    changed: [
      {
        kind: "criteria",
        id: "FR1",
        before: {
          id: "FR1",
          method: "실행 확인",
          requirements: ["FR1"],
          given: ["타이머가 멈춰 있다"],
          when: ["사용자가 timer start 명령을 실행한다"],
          then: ['시스템은 "25:00"을 출력한다'],
        },
        after: {
          id: "FR1",
          method: "실행 확인",
          requirements: ["FR1"],
          given: ["타이머가 멈춰 있다"],
          when: ["사용자가 timer start 명령을 실행한다"],
          then: ['시스템은 "25:00"과 "집중"을 출력한다'],
        },
      },
    ],
    removed: [
      {
        kind: "requirements",
        id: "FR3",
        before: {
          id: "FR3",
          text: "남은 시간이 0초가 되면, 시스템은 알림음을 재생한다.",
          sources: ["요청", "D1"],
        },
      },
      {
        kind: "criteria",
        id: "FR3",
        before: {
          id: "FR3",
          method: "사용자 확인",
          requirements: ["FR3"],
          given: ["타이머가 돌고 있다"],
          when: ["남은 시간이 0초가 된다"],
          then: ["사용자가 알림음을 듣는다"],
        },
      },
    ],
    outOfScope: { added: ["알림음 끄기"], removed: ["휴식 타이머"] },
    terms: { added: [], removed: [] },
    declared: null,
    unlisted: false,
    documents: ["docs/work/add-timer/requirements.md"],
  });
});

test("요약이 없는 이전 형식의 승인 기록이면 changes는 null이고 이유를 준다", () => {
  approveTimer();
  dropSnapshots("stage-approved");
  writeSpec(project, WORK, TIMER_WITH_D2, null);

  const { code, json } = b58(project, "report");

  expect(code).toBe(0);
  expect(json.waitingFor).toBe("approval");
  expect(json.review.changes).toBeNull();
  expect(json.review.changesReason).toBe(
    "이전 승인의 기록에 문서의 요약이 없다. 요약을 저장하기 전의 엔진이 쓴 기록이다.",
  );
  expect(json.review.requirements).toHaveLength(3);
  expect(json.next).toContain("changes가 null이면");
  const [state] = b58(project, "status").json.works;
  expect(state.approval.stage).toBe("05-requirements");
  expect(state.approval.snapshot).toBeUndefined();

  approveCurrent(project, WORK, "prompt-change");
  const reapproved = events().filter(
    (event) => event.type === "stage-approved",
  );
  expect(reapproved.at(-1)?.snapshot).toMatchObject({
    decisions: [{ id: "D1" }, { id: "D2" }],
  });
});

test("승인 전에 문서를 고치고 다시 보고하면 앞의 요청과 비교한 changes가 나온다", () => {
  const first = requestApproval(project, WORK, "타이머", TIMER, null);
  expect(first.json.review.changes).toBeNull();
  expect(events().at(-1)).toMatchObject({
    type: "approval-requested",
    snapshot: { decisions: [{ id: "D1" }], outOfScope: ["휴식 타이머"] },
  });
  writeSpec(project, WORK, TIMER_WITH_D2, null);

  const second = b58(project, "report");

  expect(second.code).toBe(0);
  expect(second.json.waitingFor).toBe("approval");
  expect(second.json.next).toContain("앞에서 보여 준 문서에서 바뀐 것");
  expect(second.json.review.changesReason).toBeNull();
  expect(second.json.review.changes).toMatchObject({
    base: "requested",
    purpose: null,
    added: [{ kind: "decisions", id: "D2" }],
    changed: [
      {
        kind: "requirements",
        id: "FR2",
        before: { sources: ["요청"] },
        after: { sources: ["요청", "D2"] },
      },
    ],
    removed: [],
    outOfScope: { added: [], removed: [] },
    documents: ["docs/work/add-timer/requirements.md"],
  });

  // 문서를 고치지 않고 다시 보고해도 같은 문서의 요청과는 비교하지 않는다.
  const repeated = b58(project, "report");

  expect(requestCount()).toBe(2);
  expect(repeated.json.review.changes).toEqual(second.json.review.changes);

  // 한 번 더 고치면 가장 최근 요청과 비교한다.
  writeSpec(
    project,
    WORK,
    TIMER_WITH_D2.replace("- 휴식 타이머", "- 휴식 타이머\n- 알림음 끄기"),
    null,
  );
  const third = b58(project, "report");

  expect(third.json.review.changes).toMatchObject({
    base: "requested",
    added: [],
    changed: [],
    removed: [],
    outOfScope: { added: ["알림음 끄기"], removed: [] },
  });
});

test("문서를 고치지 않고 다시 보고하면 처음 요청의 changes는 null로 남는다", () => {
  requestApproval(project, WORK, "타이머", TIMER, null);

  const again = b58(project, "report");

  expect(again.json.waitingFor).toBe("approval");
  expect(requestCount()).toBe(1);
  expect(again.json.review.changes).toBeNull();
  expect(again.json.review.changesReason).toBe(
    "사용자가 승인한 문서와 앞에서 승인을 요청한 다른 문서가 없다. 처음 승인을 요청하는 문서다.",
  );
});

test("승인한 문서가 있으면 그 뒤의 요청이 아니라 승인한 문서와 비교한다", () => {
  approveTimer();
  writeSpec(project, WORK, TIMER_WITH_D2, null);
  expect(b58(project, "report").json.review.changes.base).toBe("approved");
  writeSpec(
    project,
    WORK,
    TIMER_WITH_D2.replace("- 휴식 타이머", "- 알림음 끄기"),
    null,
  );

  const { json } = b58(project, "report");

  expect(requestCount()).toBe(3);
  expect(json.next).toContain("승인한 문서에서 바뀐 것");
  expect(json.review.changes).toMatchObject({
    base: "approved",
    added: [{ kind: "decisions", id: "D2" }],
    changed: [{ kind: "requirements", id: "FR2" }],
    removed: [],
    outOfScope: { added: ["알림음 끄기"], removed: ["휴식 타이머"] },
  });
});

test("요약이 없는 이전 형식의 승인 요청 기록이면 changes는 null이고 이유를 준다", () => {
  requestApproval(project, WORK, "타이머", TIMER, null);
  dropSnapshots("approval-requested");
  writeSpec(project, WORK, TIMER_WITH_D2, null);

  const { code, json } = b58(project, "report");

  expect(code).toBe(0);
  expect(json.waitingFor).toBe("approval");
  expect(json.review.changes).toBeNull();
  expect(json.review.changesReason).toBe(
    "앞의 승인 요청 기록에 문서의 요약이 없다. 요약을 저장하기 전의 엔진이 쓴 기록이다.",
  );
  expect(events().at(-1)).toMatchObject({
    type: "approval-requested",
    snapshot: { decisions: [{ id: "D1" }, { id: "D2" }] },
  });
  const [state] = b58(project, "status").json.works;
  expect(state.approvalRequest.documents).toHaveLength(1);
  expect(state.approvalRequest.snapshot).toBeUndefined();
  expect(state.requests).toBeUndefined();
});

test("실패한 보고의 next는 실패한 검사의 안내를 검사 순서대로 담는다", () => {
  const verifier = makeProject();
  try {
    startDeveloping(verifier, "add-login", "로그인", REQUIREMENTS, RUN_STORIES);
    expect(b58(verifier, "report").json.nextStage).toBe("11-verify");
    writeFileSync(join(verifier, "lint-fails"), "");

    const withoutVerdict = b58(verifier, "report");

    expect(withoutVerdict.code).toBe(1);
    const handOff = checkOf(withoutVerdict.json, "verification").output?.next;
    expect(handOff).toContain("한 번만 넘기고");
    expect(withoutVerdict.json.next).toBe(
      `검사 lint의 출력이 알려 준 문제를 고친다. ${handOff}`,
    );

    rmSync(join(verifier, "lint-fails"));
    verifierStops(verifier, "판정: 문제 있음\n- AC1.1.2: 실패. 세션이 남았다");
    const withIssues = b58(verifier, "report");

    expect(withIssues.code).toBe(1);
    const fix = checkOf(withIssues.json, "verification").output?.next;
    expect(withIssues.json.next).toBe(fix);
    expect(fix).toContain("그 에이전트가 끝난 뒤에 b58 report를 실행한다");
  } finally {
    rmSync(verifier, { recursive: true, force: true });
  }
});

test("summary의 changedFiles에서 이 작업의 문서를 뺀다", () => {
  write("app.txt", "처음\n");
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "처음");
  approveTimer(TIMER_WITHOUT_RUN);
  write("app.txt", "고쳤다\n");

  expect(b58(project, "report").json.nextStage).toBe("11-verify");
  expect(b58(project, "report").json.nextStage).toBe("12-features");
  const done = b58(project, "report");

  expect(done.json.nextStage).toBeNull();
  expect(done.json.summary.changedFiles).toEqual(["app.txt"]);
  expect(done.json.summary.changedBeforeStart).toEqual([]);
  expect(
    b58(project, "next", "--work", WORK).json.summary.changedFiles,
  ).toEqual(["app.txt"]);
});

test("brief는 검증 에이전트가 읽을 목적, 기준, 바뀐 파일을 준다", () => {
  write("app.txt", "처음\n");
  write("keep.txt", "그대로\n");
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "처음");
  const head = git("rev-parse", "HEAD");
  b58(project, "start", WORK, "--title", "타이머");
  writeSpec(project, WORK, TIMER, null);
  write("app.txt", "고쳤다\n");
  write("added.ts", "새 파일\n");
  write("커밋한 파일.txt", "커밋\n");
  git("add", "커밋한 파일.txt");
  git("commit", "-q", "-m", "둘째");
  const before = types().length;

  const { code, json } = b58(project, "brief", "--work", WORK);

  expect(code).toBe(0);
  expect(events()[0]).toMatchObject({
    type: "work-started",
    base: head,
    dirty: [],
  });
  expect(json).toEqual({
    work: { id: WORK, title: "타이머" },
    purpose:
      "사용자는 터미널에서 25분 집중 타이머를 시작해서 남은 시간을 보려고 한다.",
    size: "작음",
    stuck: null,
    criteria: [
      {
        id: "FR1",
        requirements: ["FR1"],
        given: ["타이머가 멈춰 있다"],
        when: ["사용자가 timer start 명령을 실행한다"],
        then: ['시스템은 "25:00"을 출력한다'],
      },
      {
        id: "FR2",
        requirements: ["FR2"],
        given: ["타이머가 돌고 있다"],
        when: ["사용자가 timer status 명령을 실행한다"],
        then: ['시스템은 남은 시간을 "분:초" 형식으로 출력한다'],
      },
    ],
    tests: [],
    userChecks: ["FR3"],
    outOfScope: ["휴식 타이머"],
    assumptions: [],
    earlierProblems: [],
    changedFiles: ["added.ts", "app.txt", "커밋한 파일.txt"],
    changedBeforeStart: [],
    mergedSinceStart: { commits: [], omitted: 0 },
    features: { maps: [], omitted: 0 },
    documents: ["docs/work/add-timer/requirements.md"],
  });
  expect(types()).toHaveLength(before);
});

test("brief는 승인한 문서의 범위 밖과 가정을 준다", () => {
  b58(project, "start", WORK, "--title", "타이머");
  writeSpec(
    project,
    WORK,
    TIMER.replace(
      "- 휴식 타이머",
      "- 휴식 타이머\n- 여러 탭의 할 일 합치기",
    ).replace(
      "## 가정\n\n없음",
      "## 가정\n\n- A1. 사용자는 터미널을 하나만 연다. 이유: 타이머를 한 곳에서 본다.",
    ),
    null,
  );

  const { json } = b58(project, "brief", "--work", WORK);

  expect(json.outOfScope).toEqual(["휴식 타이머", "여러 탭의 할 일 합치기"]);
  expect(json.assumptions).toEqual([
    {
      id: "A1",
      text: "사용자는 터미널을 하나만 연다. 이유: 타이머를 한 곳에서 본다.",
    },
  ]);
});

test("시작 전부터 바뀌어 있던 파일은 changedFiles에서 빼고 changedBeforeStart에 준다", () => {
  write("app.txt", "처음\n");
  write("keep.txt", "처음\n");
  write("reverted.txt", "처음\n");
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "처음");
  write("keep.txt", "시작 전에 고쳤다\n");
  write("reverted.txt", "시작 전에 고쳤다\n");
  write(".claude/settings.json", "{}\n");
  b58(project, "start", WORK, "--title", "타이머");
  writeSpec(project, WORK, TIMER, null);
  write("app.txt", "작업에서 고쳤다\n");
  write("keep.txt", "작업에서 더 고쳤다\n");
  git("checkout", "--", "reverted.txt");

  const { json } = b58(project, "brief");

  expect(events()[0]?.dirty).toEqual([
    ".claude/settings.json",
    "keep.txt",
    "reverted.txt",
  ]);
  expect(json.changedFiles).toEqual(["app.txt"]);
  expect(json.changedBeforeStart).toEqual([
    ".claude/settings.json",
    "keep.txt",
  ]);
});

test("git 저장소가 아니면 base와 changedFiles는 null이다", () => {
  b58(project, "start", WORK, "--title", "타이머");
  writeSpec(project, WORK, TIMER, null);

  const { json } = b58(project, "brief");

  expect(events()[0]?.base).toBeNull();
  expect(events()[0]?.dirty).toBeNull();
  expect(json.changedFiles).toBeNull();
  expect(json.changedBeforeStart).toBeNull();
});

test("이전 버전의 엔진이 쓴 기록도 읽는다", () => {
  b58(project, "start", WORK, "--title", "타이머");
  writeSpec(project, WORK, TIMER, null);
  const file = join(project, ".b58", "work", WORK, "events.jsonl");
  const first: Record<string, unknown> = { ...events()[0] };
  delete first.base;
  delete first.dirty;
  writeFileSync(file, `${JSON.stringify(first)}\n`);
  appendFileSync(
    file,
    `${JSON.stringify({ seq: 2, at: "2026-12-01T00:00:00.000Z", type: "verification-recorded", stage: "05-requirements", verdict: "pass", agent: null, evidence: "x.json" })}\n`,
  );

  const briefed = b58(project, "brief");
  const [state] = b58(project, "status").json.works;

  expect(briefed.code).toBe(0);
  expect(briefed.json.changedFiles).toBeNull();
  expect(state.base).toBeNull();
  expect(state.dirty).toEqual([]);
  expect(state.verification).toMatchObject({
    verdict: "pass",
    criteria: [],
    outOfScope: [],
  });
});

test("요구사항 문서가 형식 검사를 통과하지 않으면 brief는 오류를 낸다", () => {
  b58(project, "start", WORK, "--title", "타이머");

  const { code, json } = b58(project, "brief");

  expect(code).toBe(2);
  expect(json.error.code).toBe("spec-unavailable");
});

test("brief는 사용법 글에 있다", () => {
  const help = run(project, ["--help"]).stdout;

  expect(help).toContain("brief");
  expect(help).toContain(
    "next, report, approve, cancel, brief, status의 대상 작업",
  );
});

test("검증 에이전트의 기준별 판정과 범위 밖 변경을 기록한다", () => {
  approveTimer();
  b58(project, "report");

  verifierStops(project, TIMER_VERDICT);

  expect(events().at(-1)).toMatchObject({
    type: "verification-recorded",
    verdict: "pass",
    criteria: [
      {
        id: "FR1",
        result: "pass",
        note: 'timer start를 실행하고 "25:00"이 출력된 것을 봤다',
      },
      {
        id: "FR2",
        result: "unverified",
        note: "타이머를 1초 넘게 돌릴 수단이 없다",
      },
    ],
    missing: [],
    duplicated: [],
    outOfScope: ["README.md의 설치 문장을 고쳤다"],
  });
});

test("실행 확인 기준의 줄이 빠지거나 겹치면 판정이 아니다", () => {
  approveTimer();
  b58(project, "report");

  verifierStops(
    project,
    "판정: 통과\n- FR1: 통과. 봤다\n- FR1: 실패. 다시 봤다",
  );
  const { code, json } = b58(project, "report");

  expect(code).toBe(1);
  expect(events().at(-2)).toMatchObject({
    verdict: "incomplete",
    missing: ["FR2"],
    duplicated: ["FR1"],
  });
  const output = checkOf(json, "verification").output;
  expect(output?.verdict).toBe("incomplete");
  expect(output?.reason).toContain("줄이 없는 기준: FR2.");
  expect(output?.reason).toContain("줄이 두 개 이상인 기준: FR1.");
});

test("판정 줄이 통과여도 실패한 기준이 있으면 문제 있음으로 기록한다", () => {
  approveTimer();
  b58(project, "report");

  verifierStops(
    project,
    "판정: 통과\n- FR1: 실패. 25:00 대신 오류가 나왔다\n- FR2: 통과. 봤다",
  );
  const { code, json } = b58(project, "report");

  expect(code).toBe(1);
  const output = checkOf(json, "verification").output;
  expect(output?.verdict).toBe("issues");
  expect(output?.reason).toContain("실패한 기준: FR1.");
});

test("넘겨받은 에이전트도 b58 brief는 실행할 수 있다", () => {
  const developer = makeProject();
  try {
    startDeveloping(developer, "add-login", "로그인", REQUIREMENTS, STORIES);

    const allowed = hook(developer, "pre-tool-use", {
      session_id: "session-1",
      agent_id: "agent-verifier",
      agent_type: "b58-verifier",
      tool_name: "Bash",
      tool_input: { command: "b58 brief --work add-login" },
    });

    expect(allowed).toEqual({ code: 0, stdout: "", stderr: "" });
  } finally {
    rmSync(developer, { recursive: true, force: true });
  }
});

const MEDIUM = REQUIREMENTS.replace(
  "\n\n### 비기능 요구사항\n\n없음",
  [
    "",
    "- FR2. 사용자가 로그아웃을 요청하면, 시스템은 세션을 지운다. [요청]",
    "",
    "### 비기능 요구사항",
    "",
    "없음",
    "",
    "### CN1",
    "",
    "- 종류: 제약",
    "- 내용: 시스템은 세션을 쿠키에 저장한다.",
    "- 출처: 기존 시스템",
    "- 근거: 기존 시스템과 맞춘다.",
    "- 판정 방법: 실행 확인",
    "- 우선순위: 필수",
  ].join("\n"),
);
const MEDIUM_STORIES = `${STORIES}
## US1.2

- 요구사항: FR2
- 스토리: 사용자로서, 로그아웃하기를 원한다. 그래야 다른 사람이 내 정보를 보지 못한다.
- 우선순위: 선택

### AC1.2.1

- Given 사용자가 로그인했다
- When 사용자가 로그아웃을 요청한다
- Then 시스템은 세션을 지운다
- 판정 방법: 자동 테스트

### AC1.2.2

- Given 사용자가 로그인하지 않았다
- When 사용자가 로그아웃을 요청한다
- Then 시스템은 로그인 화면을 표시한다
- 판정 방법: 자동 테스트
`;

function approveMedium() {
  requestApproval(project, WORK, "로그인", MEDIUM, MEDIUM_STORIES);
  approveCurrent(project, WORK, "prompt-medium");
  expect(b58(project, "report").json.nextStage).toBe("10-develop");
}

function changeOf(entry: { kind: string; id: string }): string {
  return `${entry.kind}:${entry.id}`;
}

test("블록의 칸, 용어, 스토리, 기준이 가리키는 요구사항의 변경이 changes에 나온다", () => {
  approveMedium();
  writeSpec(
    project,
    WORK,
    MEDIUM.replace("- 출처: 기존 시스템", "- 출처: 보안 정책 문서")
      .replace("- 우선순위: 필수", "- 우선순위: 선택")
      .replace(
        "## 용어\n\n없음",
        "## 용어\n\n- 세션: 서버가 로그인한 사용자를 기억하는 기록",
      ),
    MEDIUM_STORIES.replace(
      "그래야 사용자가 자기 정보를 본다.",
      "그래야 사용자가 자기 주문을 본다.",
    ).replace("- 요구사항: FR2", "- 요구사항: FR1, FR2"),
  );

  const { json } = b58(project, "report");

  expect(json.waitingFor).toBe("approval");
  const changes = json.review.changes;
  expect(changes.changed.map(changeOf)).toEqual([
    "blocks:CN1",
    "stories:US1.1",
    "stories:US1.2",
    "criteria:AC1.2.1",
    "criteria:AC1.2.2",
  ]);
  expect(changes.changed[0]).toMatchObject({
    before: { fields: { 출처: "기존 시스템", 우선순위: "필수" } },
    after: { fields: { 출처: "보안 정책 문서", 우선순위: "선택" } },
  });
  expect(changes.changed[2]).toMatchObject({
    before: { requirements: ["FR2"], priority: "선택" },
    after: { requirements: ["FR1", "FR2"] },
  });
  expect(changes.terms).toEqual({
    added: ["세션: 서버가 로그인한 사용자를 기억하는 기록"],
    removed: [],
  });
  expect(changes.added).toEqual([]);
  expect(changes.removed).toEqual([]);
  expect(changes.unlisted).toBe(false);
});

test("요약의 항목은 같은데 문서가 다르면 unlisted가 참이다", () => {
  approveMedium();
  writeSpec(
    project,
    WORK,
    MEDIUM.replace("## 범위 밖", "\n## 범위 밖"),
    MEDIUM_STORIES,
  );

  const { json } = b58(project, "report");

  expect(json.review.changes).toMatchObject({
    purpose: null,
    added: [],
    changed: [],
    removed: [],
    outOfScope: { added: [], removed: [] },
    terms: { added: [], removed: [] },
    unlisted: true,
    documents: ["docs/work/add-timer/requirements.md"],
  });
  expect(json.next).toContain("unlisted");
});

test("새 칸이 없는 이전 요약과는 그 칸을 비교하지 않고 unlisted를 참으로 한다", () => {
  approveMedium();
  const file = join(project, ".b58", "work", WORK, "events.jsonl");
  const old = events().map((event) => {
    if (event.type !== "stage-approved") return event;
    const snapshot = { ...(event.snapshot as Record<string, unknown>) };
    delete snapshot.terms;
    delete snapshot.stories;
    delete snapshot.blocks;
    snapshot.criteria = (snapshot.criteria as Record<string, unknown>[]).map(
      ({ requirements: _, ...criterion }) => criterion,
    );
    return { ...event, snapshot };
  });
  writeFileSync(
    file,
    `${old.map((event) => JSON.stringify(event)).join("\n")}\n`,
  );
  writeSpec(
    project,
    WORK,
    MEDIUM.replace(
      "시스템은 세션을 지운다. [요청]",
      "시스템은 세션과 쿠키를 지운다. [요청]",
    ),
    MEDIUM_STORIES,
  );

  const { json } = b58(project, "report");

  expect(json.review.changes.changed.map(changeOf)).toEqual([
    "requirements:FR2",
  ]);
  expect(json.review.changes.added).toEqual([]);
  expect(json.review.changes.removed).toEqual([]);
  expect(json.review.changes.unlisted).toBe(true);
});

test("criteria-tests는 이 작업에서 더하거나 고친 줄의 테스트만 센다", () => {
  rmSync(project, { recursive: true, force: true });
  project = makeProject();
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "앞 작업");
  startDeveloping(project);
  const problemOf = (id: string) =>
    `${id} 이름에 쓴 테스트가 이 작업에서 더하거나 고친 줄에 없다. tests/login.test.ts의 테스트는 다른 작업의 테스트로 보인다. 이 작업에서 테스트를 쓰거나 고친다.`;

  const stale = b58(project, "report");

  expect(stale.code).toBe(1);
  const linked = checkOf(stale.json, "criteria-tests");
  expect(linked.passed).toBe(false);
  expect(linked.output?.problems).toEqual([
    problemOf("AC1.1.1을"),
    problemOf("AC1.1.2를"),
  ]);

  // 앞 작업의 테스트가 있는 파일에 주석만 더해서는 통과하지 않는다.
  appendFileSync(join(project, "tests", "login.test.ts"), "// 고쳤다\n");
  const touched = checkOf(b58(project, "report").json, "criteria-tests");
  expect(touched.passed).toBe(false);
  expect(touched.output?.problems).toEqual([
    problemOf("AC1.1.1을"),
    problemOf("AC1.1.2를"),
  ]);

  // git이 추적하지 않는 새 테스트 파일은 전체가 이 작업의 것이다.
  write(
    "tests/logout.test.ts",
    'test("AC1.1.1 로그아웃하면 세션을 지운다", () => {});\n',
  );
  const half = checkOf(b58(project, "report").json, "criteria-tests");
  expect(half.passed).toBe(false);
  expect(half.output?.problems).toEqual([problemOf("AC1.1.2를")]);

  // 같은 검사가 3번 실패해서 엔진이 보고를 받지 않는다. 사용자가 입력한 턴에서 이어서 한다.
  userTypes(project, "prompt-resume", "계속해");
  callsReport(project, "prompt-resume", "add-login");

  // 앞 작업의 테스트가 있는 파일에 이 작업의 테스트를 더하면 그 줄을 센다.
  appendFileSync(
    join(project, "tests", "login.test.ts"),
    'test("AC1.1.2 로그아웃한 뒤에는 세션이 없다", () => {});\n',
  );
  const done = b58(project, "report");
  expect(checkOf(done.json, "criteria-tests").passed).toBe(true);
  expect(done.json.nextStage).toBe("11-verify");
});

test("앞 작업의 테스트 이름을 고치면 그 줄을 이 작업의 테스트로 센다", () => {
  rmSync(project, { recursive: true, force: true });
  project = makeProject();
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "앞 작업");
  startDeveloping(project);
  writeFileSync(
    join(project, "tests", "login.test.ts"),
    LOGIN_TESTS.replace("세션을 만든다", "세션과 쿠키를 만든다"),
  );

  const linked = checkOf(b58(project, "report").json, "criteria-tests");

  expect(linked.passed).toBe(false);
  expect(linked.output?.problems).toEqual([
    "AC1.1.2를 이름에 쓴 테스트가 이 작업에서 더하거나 고친 줄에 없다. tests/login.test.ts의 테스트는 다른 작업의 테스트로 보인다. 이 작업에서 테스트를 쓰거나 고친다.",
  ]);
});

test("시작 전부터 커밋하지 않은 테스트는 이 작업의 테스트로 친다", () => {
  rmSync(project, { recursive: true, force: true });
  project = makeProject();
  const file = join(project, "tests", "login.test.ts");
  writeFileSync(file, "// 아직 테스트가 없다\n");
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "앞 작업");
  writeFileSync(file, LOGIN_TESTS);
  startDeveloping(project);

  const { json } = b58(project, "report");

  expect(checkOf(json, "criteria-tests").passed).toBe(true);
  expect(json.nextStage).toBe("11-verify");
});

test("바뀐 파일을 알 수 없으면 모든 테스트 파일에서 찾고 그 사실을 남긴다", () => {
  write("tests/a.test.ts", 'test("FR1 동작", () => {});');

  const known = checkCriteriaTests(
    project,
    "criteria-tests",
    automated("FR1"),
    ["tests/a.test.ts"],
  );
  const unknown = checkCriteriaTests(
    project,
    "criteria-tests",
    automated("FR1"),
    null,
  );

  expect(known.passed).toBe(true);
  expect(known.reason).not.toContain("알 수 없어서");
  expect(unknown.passed).toBe(true);
  expect(unknown.reason).toContain(
    "이 작업에서 바뀐 파일을 알 수 없어서 모든 테스트 파일에서 찾았다",
  );
});
