import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "..", "core", "engine", "cli.ts");
const FAKE_LINT = `import { existsSync } from "node:fs";
const failing = existsSync("lint-fails");
console.log(JSON.stringify({ ok: !failing, failing: failing ? ["a.ts"] : [] }));
process.exit(failing ? 1 : 0);
`;

let project = "";

function b58(cwd: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: "utf8",
  });
  const text = result.status === 2 ? result.stderr : result.stdout;
  return { code: result.status, json: JSON.parse(text) };
}

function useLintCommand(command: string[]): void {
  mkdirSync(join(project, ".b58"), { recursive: true });
  writeFileSync(
    join(project, ".b58", "config.json"),
    JSON.stringify({ checks: { lint: { command } } }),
  );
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "b58-test-"));
  writeFileSync(join(project, "fake-lint.mjs"), FAKE_LINT);
  useLintCommand([process.execPath, "fake-lint.mjs"]);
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
  expect(json.stage.id).toBe("10-develop");
  expect(json.instruction).toContain("구현한다");
  expect(json.checks).toEqual([
    { id: "lint", title: "lint", command: [process.execPath, "fake-lint.mjs"] },
  ]);
  expect(json.lastAttempt).toBeNull();
});

test("검사가 실패하면 단계가 넘어가지 않는다", () => {
  b58(project, "start", "add-login", "--title", "로그인");
  writeFileSync(join(project, "lint-fails"), "");

  const first = b58(project, "report");
  const second = b58(project, "report");

  expect(first.code).toBe(1);
  expect(second.code).toBe(1);
  expect(first.json.passed).toBe(false);
  expect(first.json.checks[0].output).toEqual({ ok: false, failing: ["a.ts"] });
  expect(existsSync(join(project, first.json.checks[0].evidence))).toBe(true);
  const directive = b58(project, "next").json;
  expect(directive.stage.id).toBe("10-develop");
  expect(directive.lastAttempt.passed).toBe(false);
});

test("검사가 통과하면 다음 단계로 넘어가고 마지막 단계 뒤에 작업이 끝난다", () => {
  b58(project, "start", "add-login", "--title", "로그인");

  const develop = b58(project, "report");
  expect(develop.code).toBe(0);
  expect(develop.json.nextStage).toBe("11-verify");
  expect(b58(project, "next").json.stage.id).toBe("11-verify");

  const verify = b58(project, "report");
  expect(verify.code).toBe(0);
  expect(verify.json.nextStage).toBeNull();
  expect(b58(project, "next", "--work", "add-login").json.done).toBe(true);
  expect(b58(project, "next").json.error.code).toBe("no-open-work");
  expect(b58(project, "report", "--work", "add-login").json.error.code).toBe(
    "work-completed",
  );
});

test("증거 파일은 검사 명령의 출력과 종료 코드를 담는다", () => {
  b58(project, "start", "add-login", "--title", "로그인");
  writeFileSync(join(project, "lint-fails"), "");

  const { json } = b58(project, "report");

  const evidence = JSON.parse(
    readFileSync(join(project, json.checks[0].evidence), "utf8"),
  );
  expect(evidence.exitCode).toBe(1);
  expect(evidence.command).toEqual([process.execPath, "fake-lint.mjs"]);
  expect(JSON.parse(evidence.stdout).failing).toEqual(["a.ts"]);
});

test("실행할 수 없는 검사 명령은 실패로 판정한다", () => {
  useLintCommand(["b58-no-such-command"]);
  b58(project, "start", "add-login", "--title", "로그인");

  const { code, json } = b58(project, "report");

  expect(code).toBe(1);
  expect(json.checks[0].passed).toBe(false);
  expect(json.checks[0].error).toBeString();
  expect(json.checks[0].exitCode).toBeNull();
  expect(b58(project, "next").json.stage.id).toBe("10-develop");
});

test("열린 작업이 여러 개면 --work 로 지정해야 한다", () => {
  b58(project, "start", "add-login", "--title", "로그인");
  b58(project, "start", "fix-typo", "--title", "오타 수정");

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
  b58(project, "start", "add-login", "--title", "로그인");
  const nested = join(project, "apps", "web");
  mkdirSync(nested, { recursive: true });

  const { code, json } = b58(nested, "report");

  expect(code).toBe(0);
  expect(json.checks[0].evidence).toBe(
    join(".b58", "work", "add-login", "evidence", "2-lint.json"),
  );
  expect(existsSync(join(nested, ".b58"))).toBe(false);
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
  expect(b58(project, "approve").json.error.code).toBe("usage");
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
