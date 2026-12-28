import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  b58,
  checkOf,
  FAKE_LINT_FILE,
  FAKE_TEST_FILE,
  makeProject,
  startDeveloping,
  useLintCommand,
  verifierStops,
} from "./helpers.ts";

let project = "";

beforeEach(() => {
  project = makeProject();
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

test("start는 작업을 만들고 첫 단계의 지시문을 준다", () => {
  const { code, json } = b58(
    project,
    "start",
    "add-login",
    "--title",
    "로그인",
  );
  expect(code).toBe(0);
  expect(json.work).toEqual({ id: "add-login", title: "로그인" });
  expect(json.stage.id).toBe("05-requirements");
  expect(json.instruction).toContain("요구사항 문서");
  expect(json.checks.map((check: { id: string }) => check.id)).toEqual([
    "spec-format",
    "conventions",
    "approval",
  ]);
  expect(json.documents).toEqual({
    requirements: "docs/work/add-login/requirements.md",
    stories: "docs/work/add-login/stories.md",
    design: "docs/work/add-login/design.md",
    contract: "docs/work/add-login/contract.md",
  });
  expect(json.approval.status).toBe("none");
  expect(json.lastAttempt).toBeNull();
});

test("요구사항 단계가 끝나면 개발 단계의 지시문을 준다", () => {
  const approved = startDeveloping(project);

  const { json } = b58(project, "next");

  expect(approved.json.nextStage).toBe("10-develop");
  expect(json.stage.id).toBe("10-develop");
  expect(json.instruction).toContain("구현한다");
  expect(json.checks).toEqual([
    {
      id: "spec-format",
      title: "요구사항 문서의 형식",
      builtin: "spec-format",
    },
    { id: "conventions", title: "컨벤션 문서", builtin: "conventions" },
    {
      id: "design-format",
      title: "설계 문서의 형식",
      builtin: "design-format",
    },
    { id: "approval", title: "사용자의 승인", builtin: "approval" },
    {
      id: "declared-changes",
      title: "바뀌는 곳과 실제 변경의 대조",
      builtin: "declared-changes",
    },
    { id: "comments", title: "주석 규칙", builtin: "comments" },
    { id: "lint", title: "lint", command: [process.execPath, FAKE_LINT_FILE] },
    {
      id: "typecheck",
      title: "타입 검사",
      command: null,
      skipped: true,
      reason: "package.json에 scripts.typecheck가 없다.",
    },
    {
      id: "test",
      title: "테스트",
      command: [process.execPath, FAKE_TEST_FILE],
    },
    {
      id: "criteria-tests",
      title: "기준과 이 작업에서 바뀐 테스트의 연결",
      builtin: "criteria-tests",
    },
  ]);
  expect(json.documents.stories).toBe("docs/work/add-login/stories.md");
  expect(json.approval.status).toBe("approved");
  expect(json.verification).toBeUndefined();
});

test("검사가 실패하면 단계가 넘어가지 않는다", () => {
  startDeveloping(project);
  writeFileSync(join(project, "lint-fails"), "");

  const first = b58(project, "report");
  const second = b58(project, "report");

  expect(first.code).toBe(1);
  expect(second.code).toBe(1);
  expect(first.json.passed).toBe(false);
  expect(first.json.waitingFor).toBeNull();
  expect(first.json.review).toBeNull();
  const lint = checkOf(first.json, "lint");
  expect(lint.output).toEqual({ ok: false, failing: ["a.ts"] });
  expect(existsSync(join(project, String(lint.evidence)))).toBe(true);
  const directive = b58(project, "next").json;
  expect(directive.stage.id).toBe("10-develop");
  expect(directive.lastAttempt.passed).toBe(false);
});

test("검사가 통과하면 다음 단계로 넘어가고 마지막 단계 뒤에 작업이 끝난다", () => {
  startDeveloping(project);

  const develop = b58(project, "report");
  expect(develop.code).toBe(0);
  expect(develop.json.nextStage).toBe("11-verify");
  expect(b58(project, "next").json.stage.id).toBe("11-verify");

  verifierStops(project, "판정: 통과");
  const verify = b58(project, "report");
  expect(verify.code).toBe(0);
  expect(verify.json.nextStage).toBe("12-features");
  expect(b58(project, "next").json.stage.id).toBe("12-features");

  const features = b58(project, "report");
  expect(features.code).toBe(0);
  expect(features.json.nextStage).toBeNull();
  expect(b58(project, "next", "--work", "add-login").json.done).toBe(true);
  expect(b58(project, "next").json.error.code).toBe("no-open-work");
  expect(b58(project, "report", "--work", "add-login").json.error.code).toBe(
    "work-completed",
  );
});

test("증거 파일은 검사 명령의 출력과 종료 코드를 담는다", () => {
  startDeveloping(project);
  writeFileSync(join(project, "lint-fails"), "");

  const { json } = b58(project, "report");

  const evidence = JSON.parse(
    readFileSync(join(project, String(checkOf(json, "lint").evidence)), "utf8"),
  );
  expect(evidence.exitCode).toBe(1);
  expect(evidence.command).toEqual([process.execPath, FAKE_LINT_FILE]);
  expect(JSON.parse(evidence.stdout).failing).toEqual(["a.ts"]);
});

test("실행할 수 없는 검사 명령은 실패로 판정한다", () => {
  useLintCommand(project, ["b58-no-such-command"]);
  startDeveloping(project);

  const { code, json } = b58(project, "report");

  expect(code).toBe(1);
  const lint = checkOf(json, "lint");
  expect(lint.passed).toBe(false);
  expect(lint.error).toBeString();
  expect(lint.exitCode).toBeNull();
  expect(b58(project, "next").json.stage.id).toBe("10-develop");
});

test("열린 작업이 여러 개면 --work 로 지정해야 한다", () => {
  startDeveloping(project, "add-login");
  startDeveloping(project, "fix-typo", "오타 수정");

  const ambiguous = b58(project, "next");
  const chosen = b58(project, "report", "--work", "fix-typo");

  expect(ambiguous.code).toBe(2);
  expect(ambiguous.json.error.code).toBe("work-ambiguous");
  expect(chosen.json.nextStage).toBe("11-verify");
  const works = b58(project, "status").json.works;
  expect(works.map((work: { current: string }) => work.current)).toEqual([
    "10-develop",
    "11-verify",
  ]);
});

test("하위 폴더에서 실행해도 프로젝트의 기록을 찾는다", () => {
  startDeveloping(project);
  const nested = join(project, "apps", "web");
  mkdirSync(nested, { recursive: true });

  const { code, json } = b58(nested, "report");

  expect(code).toBe(0);
  expect(checkOf(json, "lint").evidence).toBe(
    join(".b58", "work", "add-login", "evidence", "7-lint.json"),
  );
  expect(existsSync(join(nested, ".b58"))).toBe(false);
});

test("기록 폴더가 없으면 start는 git 저장소의 최상위 폴더에 기록을 만든다", () => {
  rmSync(join(project, ".b58"), { recursive: true });
  writeFileSync(join(project, ".git"), "gitdir: /elsewhere/worktrees/demo\n");
  const nested = join(project, "apps", "web");
  mkdirSync(nested, { recursive: true });

  const { code } = b58(nested, "start", "add-login", "--title", "로그인");

  expect(code).toBe(0);
  expect(
    existsSync(join(project, ".b58", "work", "add-login", "events.jsonl")),
  ).toBe(true);
  expect(existsSync(join(nested, ".b58"))).toBe(false);
});

test("기록 폴더가 git 최상위보다 아래에 있으면 start는 그 기록 폴더를 쓴다", () => {
  rmSync(join(project, ".b58"), { recursive: true });
  mkdirSync(join(project, ".git"));
  const nested = join(project, "apps", "web");
  mkdirSync(nested, { recursive: true });
  mkdirSync(join(project, "apps", ".b58"));

  const { code } = b58(nested, "start", "add-login", "--title", "로그인");

  expect(code).toBe(0);
  expect(
    existsSync(
      join(project, "apps", ".b58", "work", "add-login", "events.jsonl"),
    ),
  ).toBe(true);
  expect(existsSync(join(project, ".b58"))).toBe(false);
});

test("같은 작업 ID로 두 번 시작할 수 없고 형식이 틀린 ID는 받지 않는다", () => {
  b58(project, "start", "add-login", "--title", "로그인");

  expect(
    b58(project, "start", "add-login", "--title", "x").json.error.code,
  ).toBe("work-exists");
  expect(b58(project, "start", "로그인", "--title", "x").json.error.code).toBe(
    "usage",
  );
  expect(b58(project, "start", "no-title").json.error.code).toBe("usage");
});

test("사건 기록이 깨지면 명령을 실행하지 않는다", () => {
  b58(project, "start", "add-login", "--title", "로그인");
  const events = join(project, ".b58", "work", "add-login", "events.jsonl");

  appendFileSync(
    events,
    `${JSON.stringify({ seq: 2, at: "x", type: "stage-reported", stage: "11-verify", passed: true, checks: [] })}\n`,
  );

  const { code, json } = b58(project, "next");
  expect(code).toBe(2);
  expect(json.error.code).toBe("record-corrupt");
});

test("없는 명령과 없는 옵션은 사용법 오류다", () => {
  expect(b58(project, "publish").json.error.code).toBe("usage");
  expect(b58(project, "next", "--force").json.error.code).toBe("usage");
  expect(b58(project, "next", "extra").json.error.code).toBe("usage");
});

test("설정 파일이 정의되지 않은 검사를 가리키면 오류다", () => {
  writeFileSync(
    join(project, ".b58", "config.json"),
    JSON.stringify({ checks: { typo: { command: ["true"] } } }),
  );

  const { code, json } = b58(
    project,
    "start",
    "add-login",
    "--title",
    "로그인",
  );

  expect(code).toBe(2);
  expect(json.error.code).toBe("config-invalid");
});

test("오래된 잠금은 지우고 보고를 기록한다", () => {
  startDeveloping(project);
  const lock = join(project, ".b58", "work", "add-login", "lock");
  mkdirSync(lock);
  const old = new Date(Date.now() - 5 * 60 * 1000);
  utimesSync(lock, old, old);

  const { code } = b58(project, "report");

  expect(code).toBe(0);
  expect(existsSync(lock)).toBe(false);
});

test("다른 명령이 기록을 쓰는 중이면 보고를 기록하지 않는다", () => {
  b58(project, "start", "add-login", "--title", "로그인");
  const workDir = join(project, ".b58", "work", "add-login");
  mkdirSync(join(workDir, "lock"));

  const { code, json } = b58(project, "report");

  expect(code).toBe(2);
  expect(json.error.code).toBe("record-busy");
  const events = readFileSync(join(workDir, "events.jsonl"), "utf8");
  expect(events.trim().split("\n")).toHaveLength(1);
}, 15_000);
