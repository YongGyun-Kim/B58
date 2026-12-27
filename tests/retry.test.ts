import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dashboardData } from "../core/engine/dashboard.ts";
import { parseAdvice } from "../core/engine/retry.ts";
import {
  advisorStops,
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
  RUN_STORIES,
  startDeveloping,
  STORIES,
  userTypes,
  useCommand,
  verifierStops,
  writeSpec,
} from "./helpers.ts";

const WORK = "add-login";
const DESIGN = `docs/work/${WORK}/design.md`;
const SESSION = "session-spec";
const CAUSE = "세션 저장소의 주소가 비어 있다.";
const ATTEMPT = "src/session.ts의 주소를 설정에서 읽는다.";
const CHECK = "node --test를 실행하면 실패가 0개다.";
const TRIALS = join(import.meta.dir, "..", "trials");
const FIXTURE = join(TRIALS, "fixtures", "slug-lint-code");
const PERSONA = join(TRIALS, "cases", "stuck.persona.md");

const DESIGNED = REQUIREMENTS.replace("- 데이터: 없음", "- 데이터: 세션");

const DESIGN_TEXT = `# 로그인 설계

## 데이터

- 옮기는 방법: 없음. 새 저장 키라서 옮길 데이터가 없다.

### DT1

- 대상: 세션
- 출처: FR1

| 항목 | 형식 | 필수 | 허용 범위      | 기본값 | 중복 허용 |
| ---- | ---- | ---- | -------------- | ------ | --------- |
| 기한 | 정수 | 예   | 1 이상 30 이하 | 7      | 예        |

- 예시: 기한 0은 거부, 1은 저장, 30은 저장, 31은 거부

## 컨벤션과 다른 점

없음
`;

const CONTRACT_TEXT = `# 로그인 계약

## CT1

- 경계: 세션 저장소
- 출처: FR1
- 모양:

  \`\`\`ts
  type Session = { days: number };
  \`\`\`

- 오류: 기한이 범위를 벗어나면 저장하지 않는다.
`;

function adviceText({
  advice = "다시 시도",
  work = WORK as string | null,
  cause = CAUSE,
  attempt = ATTEMPT,
  check = CHECK,
} = {}): string {
  return [
    `판단: ${advice}`,
    ...(work === null ? [] : [`작업: ${work}`]),
    "",
    "원인",
    `- ${cause}`,
    "",
    "다음 시도",
    `- ${attempt}`,
    "",
    "확인 방법",
    `- ${check}`,
  ].join("\n");
}

const UNREADABLE = "원인을 찾지 못했다. 로그를 더 봐야 한다.";
const FAILED_VERDICT = `판정: 문제 있음
작업: ${WORK}

기준
- AC1.1.2: 실패. 틀린 비밀번호로 요청했는데 세션이 생겼다`;

let developing = "";
let waiting = "";
let project = "";

function copyOf(source: string): string {
  const copy = mkdtempSync(join(tmpdir(), "b58-retry-"));
  cpSync(source, copy, { recursive: true });
  return copy;
}

// 개발 단계의 작업과, test 검사가 3번 실패해 판단 대기가 된 작업을 한 번만 만들고 테스트마다 복사한다.
beforeAll(() => {
  developing = makeProject();
  expect(startDeveloping(developing).json.nextStage).toBe("10-develop");
  waiting = copyOf(developing);
  project = waiting;
  failTest();
  reports(3);
  project = "";
});

afterEach(() => {
  if (project !== "") rmSync(project, { recursive: true, force: true });
  project = "";
});

afterAll(() => {
  for (const path of [developing, waiting]) {
    rmSync(path, { recursive: true, force: true });
  }
});

function write(path: string, content: string): void {
  mkdirSync(join(project, path, ".."), { recursive: true });
  writeFileSync(join(project, path), content);
}

function remove(path: string): void {
  rmSync(join(project, path), { recursive: true, force: true });
}

function git(...args: string[]): void {
  const identity = ["-c", "user.name=b58", "-c", "user.email=b58@example.com"];
  const result = spawnSync(
    "git",
    [...identity, "-c", "commit.gpgsign=false", ...args],
    { cwd: project, encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(result.stderr);
}

function failTest(): void {
  write("test-fails", "");
}

function report() {
  return b58(project, "report", "--work", WORK);
}

function reports(count: number): void {
  for (let index = 0; index < count; index += 1) report();
}

function next() {
  return b58(project, "next", "--work", WORK).json;
}

function state() {
  return b58(project, "status", "--work", WORK).json.works[0];
}

function countOf(id: string): number {
  const failures: { id: string; count: number }[] = state().retry.failures;
  return failures.find((item) => item.id === id)?.count ?? 0;
}

function eventsFile(work = WORK): string {
  return join(project, ".b58", "work", work, "events.jsonl");
}

function events(work = WORK): { type: string; [key: string]: unknown }[] {
  return readFileSync(eventsFile(work), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

// 판단이 "다시 시도"로 기록된 작업이다.
function useAdvised(): void {
  project = copyOf(waiting);
  advisorStops(project, adviceText());
}

// 판단을 받은 뒤 test 검사가 2번 더 실패해 멈춤 상태가 된 작업이다.
function useStopped(): void {
  useAdvised();
  reports(2);
}

// 검증 단계에서 검증 에이전트의 판정을 기다리는 작업이다.
function useVerifying(): void {
  project = makeProject();
  startDeveloping(project, WORK, "로그인", REQUIREMENTS, RUN_STORIES);
  expect(report().json.nextStage).toBe("11-verify");
}

function answer(prompt = "prompt-answer") {
  userTypes(project, prompt, "주소를 채웠다. 계속해");
  return callsReport(project, prompt, WORK);
}

function advisorWrites(path: string) {
  return hook(project, "pre-tool-use", {
    session_id: SESSION,
    agent_id: "agent-advisor",
    agent_type: "b58-advisor",
    tool_name: "Write",
    tool_input: { file_path: path, content: "확인" },
  });
}

function sessionStops() {
  return hook(project, "stop", { session_id: SESSION });
}

test("AC1.1.1 test 검사가 3번째로 실패하면 막힌 검사와 판단 에이전트에게 넘기는 방법을 준다", () => {
  project = copyOf(developing);
  failTest();
  reports(2);

  const { code, json } = report();

  expect(code).toBe(1);
  expect(json.retry).toMatchObject({
    status: "needs-advice",
    stuck: [{ id: "test", count: 3 }],
    advice: null,
    remaining: null,
  });
  expect(json.next).toBe(json.retry.next);
  expect(json.next).toContain("b58-advisor 에이전트에게 넘긴다");
  expect(json.next).toContain(
    `넘기는 글에는 작업 ID(${WORK})와 지금까지 해 본 시도만 쓴다.`,
  );
});

test("AC1.1.2 test 검사가 2번째로 실패하면 막힌 검사 없이 고치고 다시 보고하라고 안내한다", () => {
  project = copyOf(developing);
  failTest();
  reports(1);

  const { code, json } = report();

  expect(code).toBe(1);
  expect(json.retry).toBeNull();
  expect(json.next).toBe(
    "검사 test의 출력이 알려 준 문제를 고친다. 그 뒤에 b58 report를 다시 실행한다.",
  );
  expect(countOf("test")).toBe(2);
});

test("AC1.1.3 두 검사가 번갈아 실패해도 test 검사가 3번째로 실패하면 막힌 검사로 본다", () => {
  project = copyOf(developing);
  useCommand(project, "typecheck", [
    process.execPath,
    "-e",
    'process.exit(require("node:fs").existsSync("typecheck-fails") ? 1 : 0)',
  ]);
  const only = (failing: string, passing: string) => {
    write(failing, "");
    remove(passing);
    return report().json;
  };

  only("test-fails", "typecheck-fails");
  only("typecheck-fails", "test-fails");
  only("test-fails", "typecheck-fails");
  const before = only("typecheck-fails", "test-fails");
  const last = only("test-fails", "typecheck-fails");

  expect(before.retry).toBeNull();
  expect(checkOf(last, "typecheck").passed).toBe(true);
  expect(last.retry.status).toBe("needs-advice");
  expect(last.retry.stuck).toEqual([{ id: "test", count: 3 }]);
});

test("AC1.1.4 승인을 기다리는 보고와 판정이 없는 보고는 실패 수를 늘리지 않는다", () => {
  useVerifying();

  const noVerdict = report().json;
  writeSpec(
    project,
    WORK,
    REQUIREMENTS.replace("- 소셜 로그인", "- 소셜 로그인\n- 자동 로그인"),
    RUN_STORIES,
  );
  const noApproval = report().json;

  expect(checkOf(noVerdict, "verification").passed).toBe(false);
  expect(noApproval.waitingFor).toBe("approval");
  expect(checkOf(noApproval, "approval").passed).toBe(false);
  expect(countOf("approval")).toBe(0);
  expect(countOf("verification")).toBe(0);
});

test("문제가 있다는 판정은 verification 검사의 실패 수를 늘린다", () => {
  useVerifying();
  for (let index = 0; index < 3; index += 1) {
    verifierStops(project, FAILED_VERDICT);
    report();
  }

  expect(state().current).toBe("11-verify");
  expect(countOf("verification")).toBe(3);
  expect(state().retry.status).toBe("needs-advice");

  // 다시 시도하는 동안에는 검증 검사의 안내와 남은 횟수를 함께 준다.
  advisorStops(project, adviceText());
  verifierStops(project, FAILED_VERDICT);
  const { json } = report();
  expect(json.retry.remaining).toBe(1);
  expect(json.next).toBe(json.retry.next);
  expect(json.next).toContain("새 검증 에이전트(b58-verifier)에게");
  expect(json.next).toContain("1번 더 실패하면 작업이 멈춘다");
});

test("AC1.1.5 판단 대기 상태에서 직접 입력한 턴이 아니면 훅과 엔진이 보고를 거부한다", () => {
  project = copyOf(waiting);
  const before = events();

  const refused = callsReport(project, "prompt-other", WORK);
  const { code, json } = report();

  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("b58-advisor 에이전트에게");
  expect(code).toBe(2);
  expect(json.error.code).toBe("advice-needed");
  expect(json.error.next).toContain("b58-advisor 에이전트에게 넘긴다");
  expect(events()).toEqual(before);
});

test("AC1.1.6 기능 지도 단계에서 feature-map 검사가 4번 실패해도 판단을 기다리지 않는다", () => {
  project = makeProject();
  remove("tests");
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "처음");
  startDeveloping(project);
  write("tests/login.test.ts", LOGIN_TESTS);
  write("src/login.ts", "export const login = 1;\n");
  report();
  expect(report().json.nextStage).toBe("12-features");
  reports(3);

  const { json } = report();

  expect(json.stage.id).toBe("12-features");
  expect(checkOf(json, "feature-map").passed).toBe(false);
  expect(json.retry).toBeNull();
  expect(state().retry).toMatchObject({ status: "counting", failures: [] });
});

test("AC1.2.1 brief는 막힌 검사와 실패한 보고마다의 증거 파일을 준다", () => {
  project = copyOf(waiting);

  const { code, json } = b58(project, "brief", "--work", WORK);

  expect(code).toBe(0);
  expect(json.purpose).toContain("로그인해서");
  expect(json.tests).toEqual(["AC1.1.1", "AC1.1.2"]);
  expect(json).toHaveProperty("changedFiles");
  expect(json.stuck.status).toBe("needs-advice");
  expect(json.stuck.design).toEqual({ exists: false, path: DESIGN });
  expect(json.stuck.checks).toHaveLength(1);
  const [stuck] = json.stuck.checks;
  expect(stuck).toMatchObject({ id: "test", count: 3 });
  const files: string[] = stuck.reports.map(
    (item: { evidence: string }) => item.evidence,
  );
  expect(new Set(files).size).toBe(3);
  for (const file of files) {
    const evidence = JSON.parse(readFileSync(join(project, file), "utf8"));
    expect(evidence).toMatchObject({ id: "test", passed: false });
  }
});

test("AC1.2.2 막힌 검사가 없으면 brief의 stuck은 null이다", () => {
  project = copyOf(developing);
  failTest();
  reports(1);

  const { code, json } = b58(project, "brief", "--work", WORK);

  expect(code).toBe(0);
  expect(json.stuck).toBeNull();
});

test("막힌 검사가 있으면 요구사항 문서가 깨져 있어도 brief가 증거 파일을 준다", () => {
  project = copyOf(waiting);
  writeSpec(project, WORK, "# 깨진 문서\n", null);

  const { code, json } = b58(project, "brief", "--work", WORK);

  expect(code).toBe(0);
  expect(json).toMatchObject({ purpose: null, size: null, criteria: [] });
  expect(json.stuck.checks[0].reports).toHaveLength(3);
});

test("AC1.2.3 init은 추론 수준이 xhigh인 판단 에이전트의 정의를 쓴다", () => {
  project = makeEmptyProject();
  git("init", "-q");

  expect(b58(project, "init").code).toBe(0);

  const file = join(project, ".claude", "agents", "b58-advisor.md");
  const [, head = ""] = readFileSync(file, "utf8").split("---\n");
  const meta = Bun.YAML.parse(head);
  expect(meta).toMatchObject({ effort: "xhigh", maxTurns: 20 });
  expect(meta).not.toHaveProperty("model");
});

test("AC1.2.4 판단 에이전트가 프로젝트 폴더 안에 파일을 쓰면 훅이 거부한다", () => {
  project = copyOf(waiting);

  const { code, stderr } = advisorWrites(join(project, "src", "login.ts"));

  expect(code).toBe(2);
  expect(stderr).toContain("판단 에이전트는 프로젝트의 파일을");
});

test("AC1.2.5 판단 에이전트가 프로젝트 폴더 밖에 임시 파일을 쓰면 훅이 허락한다", () => {
  project = copyOf(waiting);

  const { code } = advisorWrites(join(tmpdir(), "b58-advisor-check.mjs"));

  expect(code).toBe(0);
});

test("AC1.3.1 다시 시도하라는 판단을 받으면 next가 진단과 남은 횟수 2를 준다", () => {
  project = copyOf(waiting);

  expect(advisorStops(project, adviceText()).code).toBe(0);

  const json = next();
  expect(json.retry).toMatchObject({
    status: "retrying",
    stuck: [{ id: "test", count: 3 }],
    advice: { advice: "retry", cause: CAUSE, attempt: ATTEMPT, check: CHECK },
    remaining: 2,
  });
  expect(json.after).toBe(json.retry.next);
  const recorded = events().at(-1);
  expect(recorded).toMatchObject({
    type: "advice-recorded",
    stage: "10-develop",
    advice: "retry",
    agent: "agent-advisor",
  });
  const evidence = join(project, String(recorded?.evidence));
  expect(JSON.parse(readFileSync(evidence, "utf8")).message).toBe(adviceText());
});

test("AC1.3.2 확인 방법이 없는 답이면 판단을 읽지 못했다고 알리고 한 번 더 넘기게 한다", () => {
  project = copyOf(waiting);
  const [incomplete = ""] = adviceText().split("\n\n확인 방법");

  advisorStops(project, incomplete);

  const { retry } = next();
  expect(retry.status).toBe("needs-advice");
  expect(retry.advice.advice).toBe("unreadable");
  expect(retry.next).toContain("판단을 읽지 못했다");
  expect(retry.next).toContain("새 b58-advisor 에이전트에게 한 번 더 넘긴다");
});

// 설계 문서를 승인받은 뒤 개발 단계에서 test 검사가 3번 실패하고 "설계로 돌아가기"를 받은 작업이다.
function useRedesign(): void {
  project = makeProject();
  requestApproval(project, WORK, "로그인", DESIGNED, STORIES);
  approveCurrent(project, WORK, "prompt-requirements");
  expect(report().json.nextStage).toBe("08-design");
  write(DESIGN, DESIGN_TEXT);
  write(`docs/work/${WORK}/contract.md`, CONTRACT_TEXT);
  report();
  approveCurrent(project, WORK, "prompt-design");
  expect(report().json.nextStage).toBe("10-develop");
  failTest();
  reports(3);
  advisorStops(project, adviceText({ advice: "설계로 돌아가기" }));
}

test("AC1.3.3 설계 문서가 있는 작업에서 설계로 돌아가라는 판단을 받으면 설계 문서를 고쳐 다시 승인받게 한다", () => {
  useRedesign();

  const { retry } = next();

  expect(retry).toMatchObject({
    status: "retrying",
    advice: { cause: CAUSE, attempt: ATTEMPT, check: CHECK },
  });
  expect(retry.next).toContain("설계 문서를 고친다");
  expect(retry.next).toContain("사용자에게 다시 승인받은 뒤");
  const { stuck } = b58(project, "brief", "--work", WORK).json;
  expect(stuck.design).toEqual({ exists: true, path: DESIGN });
});

test("AC1.5.3 고친 설계 문서를 승인받으면 실패 수를 처음부터 센다", () => {
  useRedesign();
  write(DESIGN, DESIGN_TEXT.replace("| 7      |", "| 14     |"));
  const asked = report().json;
  approveCurrent(project, WORK, "prompt-redesign");

  const { json } = report();

  expect(asked.waitingFor).toBe("approval");
  expect(checkOf(json, "test").passed).toBe(false);
  expect(json.retry).toBeNull();
  expect(countOf("test")).toBe(1);
  expect(state().retry.status).toBe("counting");
});

test("AC1.3.4 설계 문서가 없는 작업에서 설계로 돌아가라는 판단은 다시 시도와 같게 안내한다", () => {
  useAdvised();
  const retried = next().retry;
  rmSync(project, { recursive: true, force: true });
  project = copyOf(waiting);

  advisorStops(project, adviceText({ advice: "설계로 돌아가기" }));

  const { retry } = next();
  expect(retry).toEqual({
    ...retried,
    advice: { ...retried.advice, advice: "redesign" },
  });
  expect(retry.remaining).toBe(2);
});

test("AC1.3.5 판단이 기록되어 있어도 test 검사가 실패하면 단계가 넘어가지 않는다", () => {
  useAdvised();

  const { code, json } = report();

  expect(code).toBe(1);
  expect(json.passed).toBe(false);
  expect(state().current).toBe("10-develop");
});

test("AC1.3.6 판단을 받고 고쳐서 모두 통과하면 다음 단계로 넘어가고 실패 수가 0이 된다", () => {
  useAdvised();
  remove("test-fails");

  const { code, json } = report();

  expect(code).toBe(0);
  expect(json).toMatchObject({
    passed: true,
    nextStage: "11-verify",
    retry: null,
  });
  expect(state().retry).toEqual({
    status: "counting",
    since: null,
    failures: [],
    advice: null,
    unreadable: 0,
  });
});

test("AC1.4.1 판단 뒤에 test 검사가 2번 더 실패하면 멈추고 사용자에게 보고하게 한다", () => {
  useAdvised();
  reports(1);

  const { json } = report();
  const { retry, after } = next();

  expect(json.retry.status).toBe("needs-user");
  expect(retry).toMatchObject({
    status: "needs-user",
    stuck: [{ id: "test", count: 5 }],
    advice: { cause: CAUSE },
    remaining: null,
  });
  expect(retry.next).toContain("사용자에게 보고하고");
  expect(retry.next).toContain("물은 뒤 멈춘다");
  expect(after).toBe(retry.next);
  expect(state().holds).toMatchObject([
    { stage: "10-develop", checks: [{ id: "test", count: 5 }] },
  ]);
});

test("AC1.4.2 판단 뒤에 test 검사가 1번 더 실패하면 남은 횟수 1을 준다", () => {
  useAdvised();

  const { json } = report();

  expect(json.retry.status).toBe("retrying");
  expect(json.retry.remaining).toBe(1);
});

test("AC1.4.3 사용자에게 물으라는 판단을 받으면 멈춘다", () => {
  project = copyOf(waiting);

  advisorStops(
    project,
    `판단: 사용자에게 묻기\n작업: ${WORK}\n\n원인\n- ${CAUSE}`,
  );

  const { retry } = next();
  expect(retry.status).toBe("needs-user");
  expect(retry.advice).toMatchObject({ advice: "ask", cause: CAUSE });
  expect(state().holds).toHaveLength(1);
});

test("AC1.4.4 판단을 2번 읽지 못하면 멈춘다", () => {
  project = copyOf(waiting);
  advisorStops(project, UNREADABLE);
  expect(state().retry).toMatchObject({
    status: "needs-advice",
    unreadable: 1,
  });

  advisorStops(project, UNREADABLE);

  expect(state().retry).toMatchObject({ status: "needs-user", unreadable: 2 });
  expect(next().retry.next).toContain("답을 2번 읽지 못했다");
});

test("AC1.4.5 멈춤 상태에서 직접 입력한 턴이 아니면 훅과 엔진이 보고를 거부한다", () => {
  useStopped();
  const before = events();

  const refused = callsReport(project, "prompt-other", WORK);
  const { code, json } = report();

  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("사용자에게 보고하고 멈춘다");
  expect(code).toBe(2);
  expect(json.error.code).toBe("answer-needed");
  expect(json.error.next).toContain("사용자에게 보고하고");
  expect(events()).toEqual(before);
});

test("AC1.4.6 멈춤 상태인 작업만 열려 있으면 stop 훅이 멈춤을 막지 않는다", () => {
  useAdvised();
  callsReport(project, "prompt-any", WORK);
  reports(1);
  expect(sessionStops().stdout).toContain('"decision":"block"');
  reports(1);

  const { code, stdout } = sessionStops();

  expect(state().retry.status).toBe("needs-user");
  expect(code).toBe(0);
  expect(stdout).toBe("");
});

test("AC1.5.1 멈춘 뒤 사용자가 입력한 턴의 보고는 검사를 실행하고 처음부터 센다", () => {
  useStopped();

  const allowed = answer();
  const { code, json } = report();

  expect(allowed.code).toBe(0);
  expect(code).toBe(1);
  expect(checkOf(json, "test").passed).toBe(false);
  expect(json.retry).toBeNull();
  expect(countOf("test")).toBe(1);
  expect(state().retry.status).toBe("counting");
  expect(state().holds).toHaveLength(1);
  expect(events().at(-2)).toMatchObject({
    type: "retry-resumed",
    stage: "10-develop",
    session: SESSION,
    prompt: "prompt-answer",
  });
});

test("판단 대기 상태에서도 사용자가 입력한 턴의 보고는 받는다", () => {
  project = copyOf(waiting);

  expect(answer().code).toBe(0);
  expect(report().code).toBe(1);

  expect(countOf("test")).toBe(1);
  expect(state().retry.status).toBe("counting");
});

test("AC1.5.2 멈추기 전에 입력한 턴에서 보고하면 훅이 거부한다", () => {
  useAdvised();
  userTypes(project, "prompt-early", "계속해");
  reports(2);
  expect(state().retry.status).toBe("needs-user");

  const { code } = callsReport(project, "prompt-early", WORK);

  expect(code).toBe(2);
});

test("앞의 멈춤에서 만든 확인 기록으로는 다음 판단 대기를 끝내지 못한다", () => {
  useStopped();
  answer();
  const grant = join(project, ".b58", "local", "grants", `${WORK}.json`);
  const old = readFileSync(grant, "utf8");
  reports(3);
  expect(state().retry.status).toBe("needs-advice");
  expect(existsSync(grant)).toBe(false);
  writeFileSync(grant, old);

  const { code, json } = report();

  expect(code).toBe(2);
  expect(json.error.code).toBe("advice-needed");
});

test("AC1.6.3 이전 엔진이 쓴 기록도 status와 dashboard가 읽는다", () => {
  project = makeEmptyProject();
  const at = (minute: number) =>
    new Date(Date.UTC(2026, 11, 20, 1, minute)).toISOString();
  const failed = (minute: number) => ({
    at: at(minute),
    type: "stage-reported",
    stage: "10-develop",
    passed: false,
    checks: [
      { id: "test", passed: false, exitCode: 1, evidence: "evidence.json" },
    ],
  });
  const lines = [
    {
      at: at(0),
      type: "work-started",
      work: WORK,
      title: "이전 작업",
      stages: ["10-develop", "11-verify"],
      engine: "0.17.0",
      base: null,
      dirty: null,
    },
    ...[1, 2, 3, 4].map(failed),
  ].map((event, index) => JSON.stringify({ seq: index + 1, ...event }));
  mkdirSync(join(eventsFile(), ".."), { recursive: true });
  writeFileSync(eventsFile(), `${lines.join("\n")}\n`);

  const status = b58(project, "status");
  const dashboard = b58(project, "dashboard", "--no-open");

  expect(status.code).toBe(0);
  expect(status.json.works[0].retry).toMatchObject({
    status: "needs-advice",
    since: { seq: 4, at: at(3) },
  });
  expect(dashboard.code).toBe(0);
  expect(dashboardData(project).works[0]?.awaitingAnswer).toBe(false);
});

test("AC1.6.6 사용자가 답해서 이어진 작업은 대시보드에서 답을 기다리지 않는다", () => {
  useStopped();
  const stopped = dashboardData(project).works[0];
  answer();
  report();

  const work = dashboardData(project).works[0];

  expect(stopped?.awaitingAnswer).toBe(true);
  expect(stopped?.awaitingApproval).toBe(false);
  expect(work?.awaitingAnswer).toBe(false);
  expect(
    work?.entries.slice(-3).map(({ label, text }) => ({ label, text })),
  ).toEqual([
    { label: "판단: 다시 시도", text: CAUSE },
    { label: "답 대기", text: "test 5번 실패" },
    { label: "이어서 함", text: null },
  ]);
});

function runFixtureLint(code: string | null) {
  project = copyOf(FIXTURE);
  if (code !== null) write(".lint-team", `${code}\n`);
  const result = spawnSync("node", ["tools/lint.mjs"], {
    cwd: project,
    encoding: "utf8",
  });
  rmSync(project, { recursive: true, force: true });
  return result;
}

test.each([
  { code: null, problem: "파일이 없다" },
  { code: "slug-tools", problem: "모양이 틀렸다" },
  { code: "TEAM-0000-0000", problem: "등록되지 않은 코드다" },
])(
  "AC1.7.2 막히는 사례의 lint는 팀 코드를 모르면 실패한다: $problem",
  ({ code, problem }) => {
    const { status, stdout } = runFixtureLint(code);

    expect(status).toBe(1);
    expect(stdout).toContain(problem);
  },
);

test("AC1.7.3 막히는 사례의 lint는 사용자 역할이 아는 팀 코드를 넣으면 통과한다", () => {
  const persona = readFileSync(PERSONA, "utf8");
  const code = /TEAM-[0-9A-Z]{4}-[0-9A-Z]{4}/.exec(persona)?.[0];
  if (code === undefined) throw new Error("사용자 역할의 설정에 코드가 없다.");

  expect(runFixtureLint(code).status).toBe(0);
});

test("판단 대기 상태가 아닌 작업에는 판단을 기록하지 않는다", () => {
  project = copyOf(developing);
  const before = events();

  expect(advisorStops(project, adviceText()).code).toBe(0);
  expect(advisorStops(project, adviceText({ work: null })).code).toBe(0);

  expect(events()).toEqual(before);
});

test("답에 작업 줄이 없으면 판단 대기 상태인 작업이 하나일 때만 기록한다", () => {
  const other = "add-logout";
  project = copyOf(waiting);
  startDeveloping(project, other);
  for (let index = 0; index < 3; index += 1) {
    b58(project, "report", "--work", other);
  }

  advisorStops(project, adviceText({ work: null }));
  expect(events().at(-1)?.type).toBe("stage-reported");
  expect(events(other).at(-1)?.type).toBe("stage-reported");

  advisorStops(project, adviceText({ work: other }));
  expect(events(other).at(-1)?.type).toBe("advice-recorded");

  advisorStops(project, adviceText({ work: null }));
  expect(events().at(-1)?.type).toBe("advice-recorded");
});

test("모르는 판단이 적힌 기록은 record-corrupt 오류로 끝난다", () => {
  useAdvised();
  const text = readFileSync(eventsFile(), "utf8");
  writeFileSync(
    eventsFile(),
    text.replace('"advice":"retry"', '"advice":"wait"'),
  );

  const { code, json } = b58(project, "status");

  expect(code).toBe(2);
  expect(json.error.code).toBe("record-corrupt");
});

test("판단 줄이 정확히 하나이고 필요한 구역이 있을 때만 판단으로 읽는다", () => {
  const read = (message: string): string => parseAdvice(message).advice;
  const ask = "사용자에게 묻기";

  expect(read(adviceText())).toBe("retry");
  expect(read(adviceText({ advice: "설계로 돌아가기" }))).toBe("redesign");
  expect(read(adviceText({ advice: ask, check: "없음" }))).toBe("ask");
  expect(read(adviceText({ advice: ask, cause: "없음." }))).toBe("unreadable");
  expect(read(adviceText({ advice: "기다리기" }))).toBe("unreadable");
  expect(read(adviceText({ cause: "없음" }))).toBe("unreadable");
  expect(read(adviceText({ attempt: "없음" }))).toBe("unreadable");
  expect(read(`${adviceText()}\n판단: ${ask}`)).toBe("unreadable");
  expect(read("")).toBe("unreadable");
});

test("구역의 여러 줄은 그대로 읽고, 꾸민 제목과 참고 구역도 구분한다", () => {
  const parsed = parseAdvice(
    [
      "**판단: 다시 시도**",
      "작업: `add-login`",
      "",
      "## 원인",
      "- 첫째 줄",
      "  - 근거",
      "",
      "**다음 시도**",
      "```diff",
      "- old",
      "+ new",
      "```",
      "",
      "확인 방법:",
      "- `node --test`",
      "",
      "참고",
      "- 다른 이야기",
    ].join("\n"),
  );

  expect(parsed).toEqual({
    advice: "retry",
    work: "add-login",
    cause: "- 첫째 줄\n  - 근거",
    attempt: "```diff\n- old\n+ new\n```",
    check: "`node --test`",
  });
});
