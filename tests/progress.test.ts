import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  lstatSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  dashboardData,
  type DashboardData,
  type DashboardWork,
} from "../core/engine/dashboard.ts";
import { FILTER_SCRIPT } from "../core/engine/dashboard-page.ts";
import { engineCalls } from "../core/engine/hooks.ts";
import { WORK_ID } from "../core/engine/record.ts";
import {
  b58,
  callsCancel,
  CLI,
  hook,
  makeProject,
  requestApproval,
  run,
  startDeveloping,
  userTypes,
} from "./helpers.ts";

const STAGES = [
  "05-requirements",
  "08-design",
  "10-develop",
  "11-verify",
  "12-features",
];
const DASHBOARD = join(".b58", "local", "dashboard.html");

let project = "";

beforeEach(() => {
  project = makeProject();
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

function at(minute: number): string {
  return new Date(Date.UTC(2026, 11, 14, 1, minute, 0)).toISOString();
}

function check(id: string, passed: boolean) {
  return { id, passed, exitCode: null, evidence: `.b58/evidence/${id}.json` };
}

function started(work: string, title: string, stages = STAGES) {
  return {
    at: at(0),
    type: "work-started",
    work,
    title,
    stages,
    engine: "0.13.0",
    base: null,
    dirty: null,
  };
}

// 엔진이 쓰는 것과 같은 모양의 기록을 직접 쓴다. 순번은 순서대로 붙인다.
function writeEvents(work: string, events: object[]): void {
  const dir = join(project, ".b58", "work", work);
  mkdirSync(dir, { recursive: true });
  const lines = events.map((event, index) =>
    JSON.stringify({ seq: index + 1, ...event }),
  );
  writeFileSync(join(dir, "events.jsonl"), `${lines.join("\n")}\n`);
}

const DOCUMENT = { path: "docs/work/reopened/requirements.md", sha256: "a" };

// 요구사항을 승인받고 설계를 건너뛴 뒤, 개발 단계에서 엔진이 설계 단계를 다시 연 작업이다.
function writeReopenedWork(): void {
  writeEvents("reopened", [
    started("reopened", "다시 연 작업"),
    {
      at: at(1),
      type: "stage-reported",
      stage: "05-requirements",
      passed: false,
      checks: [check("spec-format", false), check("approval", false)],
    },
    {
      at: at(2),
      type: "approval-requested",
      stage: "05-requirements",
      documents: [DOCUMENT],
      snapshot: null,
    },
    {
      at: at(3),
      type: "stage-approved",
      stage: "05-requirements",
      documents: [DOCUMENT],
      session: "session-1",
      prompt: "prompt-1",
      origin: "typed",
      snapshot: null,
    },
    {
      at: at(4),
      type: "stage-reported",
      stage: "05-requirements",
      passed: true,
      checks: [check("spec-format", true), check("approval", true)],
    },
    {
      at: at(4),
      type: "stage-skipped",
      stage: "08-design",
      reason: "바뀌는 곳이 설계의 조건에 걸리지 않았다.",
    },
    {
      at: at(6),
      type: "stage-reported",
      stage: "10-develop",
      passed: false,
      checks: [check("approval", true), check("lint", false)],
    },
    {
      at: at(7),
      type: "stage-reopened",
      stage: "10-develop",
      target: "08-design",
      reason: "고친 바뀌는 곳이 조건 4에 걸리는데 설계 문서가 없다.",
      conditions: [4],
    },
  ]);
}

const HOSTILE_TITLE =
  '</script><script>window.hacked = 1</script><img src=x onerror="alert(1)">';
const HOSTILE_PROBLEM = "</SCRIPT><script>alert(2)</script>\n<b>굵게</b>";

// 제목, 검증의 문제, 그만둔 이유에 HTML이 들어 있는 작업이다.
function writeHostileWork(): void {
  writeEvents("hostile", [
    started("hostile", HOSTILE_TITLE),
    {
      at: at(1),
      type: "verification-recorded",
      stage: "05-requirements",
      verdict: "issues",
      agent: null,
      evidence: ".b58/evidence/verdict.json",
      criteria: [{ id: "FR1", result: "fail", note: "<i>note</i>" }],
      missing: [],
      duplicated: [],
      outOfScope: [],
      problems: [HOSTILE_PROBLEM],
    },
    {
      at: at(2),
      type: "work-cancelled",
      stage: "05-requirements",
      reason: "<b>그만</b> </script>",
      session: "session-1",
      prompt: "prompt-1",
      origin: "typed",
    },
  ]);
}

function writeFile(path: string, text: string): void {
  mkdirSync(join(project, path, ".."), { recursive: true });
  writeFileSync(join(project, path), text);
}

function readDashboard(): { html: string; data: DashboardData } {
  const html = readFileSync(join(project, DASHBOARD), "utf8");
  const match =
    /<script type="application\/json" id="b58-data">([^]*?)<\/script>/.exec(
      html,
    );
  if (match === null) throw new Error("대시보드에 데이터가 없다.");
  return { html, data: JSON.parse(match[1] ?? "") };
}

function textStatus(...args: string[]): string {
  const result = run(project, ["status", "--text", ...args]);
  expect(result.code).toBe(0);
  return result.stdout;
}

test("start, next, report는 그 작업의 단계 목록으로 센 진행 상황을 준다. 건너뛴 설계도 전체 수에 든다", () => {
  const begun = b58(project, "start", "new-work", "--title", "새 작업");
  const waiting = requestApproval(project, "wait-work");
  const skipped = startDeveloping(project);
  const next = (work: string) => b58(project, "next", "--work", work);
  const report = () => b58(project, "report", "--work", "add-login");

  expect(begun.json.progress).toBe("요구사항 (1/5)");
  expect(waiting.json.waitingFor).toBe("approval");
  expect(waiting.json.progress).toBe("요구사항 (1/5)");
  expect(skipped.json.skipped).toMatchObject({ stage: "08-design" });
  expect(skipped.json.progress).toBe("개발 (3/5)");
  expect(next("add-login").json.progress).toBe("개발 (3/5)");
  expect(report().json.progress).toBe("검증 (4/5)");
  expect(report().json.progress).toBe("기능 지도 (5/5)");
  const done = report();
  expect(done.json.nextStage).toBeNull();
  expect(done.json.progress).toBe("끝남 (5/5)");
  expect(next("add-login").json.progress).toBe("끝남 (5/5)");
});

test("단계가 넷인 예전 작업은 넷으로 세고, 그만둔 작업은 그만둔 단계를 알린다", () => {
  b58(project, "start", "old-work", "--title", "예전 작업");
  const file = join(project, ".b58", "work", "old-work", "events.jsonl");
  const [first = "", ...rest] = readFileSync(file, "utf8").split("\n");
  const event = JSON.parse(first);
  event.stages = ["05-requirements", "10-develop", "11-verify", "12-features"];
  writeFileSync(file, [JSON.stringify(event), ...rest].join("\n"));

  expect(b58(project, "next").json.progress).toBe("요구사항 (1/4)");

  userTypes(project, "prompt-1", "그만둬");
  callsCancel(project, "prompt-1", "old-work");
  const cancelled = b58(
    project,
    "cancel",
    "--work",
    "old-work",
    "--reason",
    "사용자가 그만두라고 했다",
  );
  expect(cancelled.code).toBe(0);
  expect(cancelled.json.progress).toBe("요구사항에서 그만둠 (1/4)");
});

test("엔진이 다시 연 작업은 다시 연 단계를 지금 단계로 센다", () => {
  writeReopenedWork();

  const { json } = b58(project, "next");

  expect(json.stage.id).toBe("08-design");
  expect(json.progress).toBe("설계 (2/5)");
});

test("status는 기본으로 JSON을 출력하고, --text는 열린 작업을 먼저 둔 사람용 표를 출력한다", () => {
  startDeveloping(project, "done-work", "끝낸 일");
  b58(project, "report", "--work", "done-work");
  b58(project, "report", "--work", "done-work");
  b58(project, "report", "--work", "done-work");
  writeReopenedWork();
  writeHostileWork();

  const json = b58(project, "status");
  const text = textStatus();
  const lines = text.split("\n");

  expect(json.code).toBe(0);
  expect(json.json.works.map((work: { id: string }) => work.id)).toEqual([
    "done-work",
    "hostile",
    "reopened",
  ]);
  expect(lines[0]).toBe("작업 3개: 열림 1, 끝남 1, 그만둠 1");
  expect(lines[2]).toMatch(
    /^작업\s+진행\s+요구사항\s+설계\s+개발\s+검증\s+기능 지도$/,
  );
  // 열린 작업이 먼저 나오고, 닫힌 작업은 최근에 닫힌 것부터 나온다.
  const rows = lines.filter((line) => /^[a-z]/.test(line));
  expect(rows.map((row) => row.split(/\s+/)[0])).toEqual([
    "reopened",
    "done-work",
    "hostile",
  ]);
  expect(rows[0]).toMatch(
    /^reopened\s+설계 \(2\/5\)\s+완료\s+다시 열림\s+남음\s+남음\s+남음$/,
  );
  expect(rows[1]).toMatch(
    /^done-work\s+끝남 \(5\/5\)\s+완료\s+건너뜀\s+완료\s+완료\s+완료$/,
  );
  expect(rows[2]).toMatch(
    /^hostile\s+요구사항에서 그만둠 \(1\/5\)\s+그만둠\s+남음\s+남음\s+남음\s+남음$/,
  );
  // 한글은 두 칸으로 세서 칸을 맞춘다. 진행 칸이 모든 줄에서 같은 자리에서 시작한다.
  const column = (row: string) =>
    row.indexOf("  ") + row.slice(row.indexOf("  ")).search(/\S/);
  expect(new Set(rows.map(column)).size).toBe(1);
  expect(text).toContain("  끝낸 일\n  시작 ");
  expect(text).toMatch(/시작 \d{4}-\d{2}-\d{2} \d{2}:\d{2}, 끝 -/);
  expect(text).toContain("그만둔 이유: <b>그만</b> </script>");
  expect(text).not.toContain("\u001b");

  expect(textStatus("--work", "reopened").split("\n")[0]).toBe(
    "작업 1개: 열림 1, 끝남 0, 그만둠 0",
  );
});

test("status --text는 제목의 터미널 제어 문자와 줄바꿈을 빈칸으로 바꾼다", () => {
  writeEvents("control", [started("control", "앞\u001b[2J뒤\n다음 줄")]);

  const text = textStatus();

  expect(text).not.toContain("\u001b");
  expect(text).toContain("  앞 [2J뒤 다음 줄\n");
});

test("status --text는 단계 ID와 작업 ID에 든 제어 문자와 방향 바꿈 문자도 지운다", () => {
  writeEvents("ids", [
    started("ids", "제목\u202e거꾸로", [
      "05-requirements",
      "99-\u001b]0;hijack\u0007x",
    ]),
  ]);

  const text = textStatus();

  expect(text).not.toContain("\u001b");
  expect(text).not.toContain("\u0007");
  expect(text).not.toContain("\u202e");
});

test("dashboard.html이 심볼릭 링크면 링크를 따라가지 않고 링크를 파일로 바꾼다", () => {
  startDeveloping(project, "add-login", "로그인");
  const outside = mkdtempSync(join(tmpdir(), "b58-outside-"));
  const target = join(outside, "victim.txt");
  writeFileSync(target, "그대로");
  mkdirSync(join(project, ".b58", "local"), { recursive: true });
  symlinkSync(target, join(project, DASHBOARD));

  const { code } = b58(project, "dashboard", "--no-open");

  expect(code).toBe(0);
  expect(readFileSync(target, "utf8")).toBe("그대로");
  expect(lstatSync(join(project, DASHBOARD)).isSymbolicLink()).toBe(false);
  rmSync(outside, { recursive: true, force: true });
});

test(".gitignore 자리에 가리키는 곳이 없는 링크가 있어도 따라가서 쓰지 않는다", () => {
  startDeveloping(project, "add-login", "로그인");
  const outside = mkdtempSync(join(tmpdir(), "b58-outside-"));
  const target = join(outside, "planted");
  const ignore = join(project, ".b58", "local", ".gitignore");
  rmSync(ignore, { force: true });
  symlinkSync(target, ignore);

  const { code } = b58(project, "dashboard", "--no-open");

  expect(code).toBe(0);
  expect(existsSync(target)).toBe(false);
  rmSync(outside, { recursive: true, force: true });
});

test("local 폴더가 심볼릭 링크면 대시보드를 쓰지 않는다", () => {
  startDeveloping(project, "add-login", "로그인");
  const outside = mkdtempSync(join(tmpdir(), "b58-outside-"));
  rmSync(join(project, ".b58", "local"), { recursive: true, force: true });
  symlinkSync(outside, join(project, ".b58", "local"));

  const { code, json } = b58(project, "dashboard", "--no-open");

  expect(code).toBe(2);
  expect(json.error.code).toBe("local-unsafe-path");
  expect(existsSync(join(outside, "dashboard.html"))).toBe(false);
  rmSync(outside, { recursive: true, force: true });
});

test("대시보드의 데이터는 단계마다 상태, 머문 시간, 실패한 보고, 기록, 문서 링크를 담는다", () => {
  writeReopenedWork();
  writeFile("docs/work/reopened/requirements.md", "# 요구사항\n");
  writeFile("docs/work/reopened/설계 (안).md", "# 설계\n");
  writeFile(
    "docs/features/settings.md",
    "# 설정\n\n## 바꾼 작업\n\n- reopened\n",
  );
  writeFile("docs/features/other.md", "# 다른 것\n\n## 바꾼 작업\n\n- other\n");
  const now = new Date(Date.UTC(2026, 11, 14, 1, 10, 0));

  const data = dashboardData(project, now);

  expect(data.counts).toEqual({ open: 1, completed: 0, cancelled: 0 });
  expect(data.generatedAt).toBe(now.toISOString());
  const [work] = data.works;
  expect(work).toMatchObject({
    id: "reopened",
    phase: "open",
    phaseLabel: "열림",
    progress: "설계 (2/5)",
    engine: "0.13.0",
    endedAt: null,
  });
  expect(work?.stages).toEqual([
    {
      id: "05-requirements",
      title: "요구사항",
      status: "completed",
      label: "완료",
      durationMs: 4 * 60_000,
      ongoing: false,
      failedReports: 1,
      failedChecks: ["spec-format"],
    },
    {
      id: "08-design",
      title: "설계",
      status: "reopened",
      label: "다시 열림",
      durationMs: 3 * 60_000,
      ongoing: true,
      failedReports: 0,
      failedChecks: [],
    },
    {
      id: "10-develop",
      title: "개발",
      status: "pending",
      label: "남음",
      durationMs: 3 * 60_000,
      ongoing: false,
      failedReports: 1,
      failedChecks: ["lint"],
    },
    {
      id: "11-verify",
      title: "검증",
      status: "pending",
      label: "남음",
      durationMs: null,
      ongoing: false,
      failedReports: 0,
      failedChecks: [],
    },
    {
      id: "12-features",
      title: "기능 지도",
      status: "pending",
      label: "남음",
      durationMs: null,
      ongoing: false,
      failedReports: 0,
      failedChecks: [],
    },
  ]);
  expect(
    work?.entries.map(({ at: time, stage, label, text }) => ({
      time,
      stage,
      label,
      text,
    })),
  ).toEqual([
    { time: at(2), stage: "요구사항", label: "승인 요청", text: null },
    { time: at(3), stage: "요구사항", label: "승인", text: null },
    {
      time: at(4),
      stage: "설계",
      label: "건너뜀",
      text: "바뀌는 곳이 설계의 조건에 걸리지 않았다.",
    },
    {
      time: at(7),
      stage: "설계",
      label: "다시 열림 (개발에서)",
      text: "고친 바뀌는 곳이 조건 4에 걸리는데 설계 문서가 없다.",
    },
  ]);
  expect(work?.documents).toEqual([
    {
      name: "requirements.md",
      href: "../../docs/work/reopened/requirements.md",
    },
    {
      name: "설계 (안).md",
      href: `../../docs/work/reopened/${encodeURIComponent("설계")}%20%28${encodeURIComponent("안")}%29.md`,
    },
  ]);
  expect(work?.maps).toEqual([
    { name: "settings", href: "../../docs/features/settings.md" },
  ]);
});

test("대시보드는 검증 판정과 문제, 그만둔 단계와 이유를 담고, 끝난 작업은 머문 시간이 멈춘다", () => {
  writeHostileWork();

  const [work] = dashboardData(project).works;

  expect(work?.phase).toBe("cancelled");
  expect(work?.progress).toBe("요구사항에서 그만둠 (1/5)");
  expect(work?.endedAt).toBe(at(2));
  expect(work?.stages[0]).toMatchObject({
    status: "cancelled",
    label: "그만둠",
    durationMs: 2 * 60_000,
    ongoing: false,
  });
  expect(work?.entries).toEqual([
    {
      at: at(1),
      stage: "요구사항",
      label: "검증 판정: 문제 있음",
      text: "기준 통과 0, 실패 1, 확인 못 함 0",
      problems: [HOSTILE_PROBLEM],
    },
    {
      at: at(2),
      stage: "요구사항",
      label: "그만둠",
      text: "<b>그만</b> </script>",
      problems: [],
    },
  ]);
});

function reported(
  minute: number,
  stage: string,
  passed: boolean,
  checks = [check("approval", passed)],
) {
  return { at: at(minute), type: "stage-reported", stage, passed, checks };
}

function requested(minute: number, stage: string) {
  const type = "approval-requested";
  return { at: at(minute), type, stage, documents: [DOCUMENT], snapshot: null };
}

function approved(minute: number, stage: string) {
  return {
    at: at(minute),
    type: "stage-approved",
    stage,
    documents: [DOCUMENT],
    session: "session-1",
    prompt: `prompt-${minute}`,
    origin: "typed",
    snapshot: null,
  };
}

function cancelled(minute: number, stage: string) {
  return {
    at: at(minute),
    type: "work-cancelled",
    stage,
    reason: "사용자가 그만두라고 했다.",
    session: "session-1",
    prompt: `prompt-${minute}`,
    origin: "typed",
  };
}

// 형식 검사는 통과하고 승인 검사만 실패한 보고다. 엔진은 이 보고 뒤에 승인 요청을 기록한다.
const ONLY_APPROVAL = [check("spec-format", true), check("approval", false)];
const REQ = "05-requirements";
const DEV = "10-develop";

test("승인 대기는 지금 단계의 마지막 승인 요청 뒤에 승인이 없을 때만 붙는다", () => {
  const asked = [reported(1, REQ, false, ONLY_APPROVAL), requested(1, REQ)];
  writeEvents("asked", [started("asked", "요청만 있다"), ...asked]);
  writeEvents("approved", [
    started("approved", "요청 뒤 승인"),
    ...asked,
    approved(2, REQ),
  ]);
  // 승인 뒤에 문서가 바뀌어서 같은 단계에서 엔진이 다시 요청했다.
  writeEvents("asked-again", [
    started("asked-again", "승인 뒤 다시 요청"),
    ...asked,
    approved(2, REQ),
    reported(3, REQ, false, ONLY_APPROVAL),
    requested(3, REQ),
  ]);
  // 승인 전에 문서가 바뀌어서 엔진이 바뀐 문서로 다시 요청했다.
  writeEvents("changed", [
    started("changed", "승인 전에 문서가 바뀜"),
    ...asked,
    reported(2, REQ, false, ONLY_APPROVAL),
    requested(2, REQ),
  ]);
  // 요청 뒤에 문서를 고쳤더니 형식 검사가 실패했다. 에이전트가 먼저 고칠 것이 있다.
  writeEvents("fixing", [
    started("fixing", "요청 뒤 형식 검사 실패"),
    ...asked,
    reported(2, REQ, false, [
      check("spec-format", false),
      check("approval", false),
    ]),
  ]);
  writeEvents("skipped", [
    started("skipped", "설계를 건너뜀"),
    ...asked,
    approved(2, REQ),
    reported(3, REQ, true),
    {
      at: at(3),
      type: "stage-skipped",
      stage: "08-design",
      reason: "조건 없음",
    },
    reported(4, DEV, false, [check("approval", true), check("lint", false)]),
  ]);
  // 개발 단계에서 받은 요청은 엔진이 설계 단계를 다시 연 뒤에는 지금 단계의 요청이 아니다.
  writeEvents("reopened", [
    started("reopened", "다시 연 단계"),
    reported(1, REQ, true),
    {
      at: at(1),
      type: "stage-skipped",
      stage: "08-design",
      reason: "조건 없음",
    },
    reported(2, DEV, false, [check("lint", true), check("approval", false)]),
    requested(2, DEV),
    {
      at: at(3),
      type: "stage-reopened",
      stage: DEV,
      target: "08-design",
      reason: "설계 문서가 없다.",
      conditions: [4],
    },
  ]);
  writeEvents("done", [
    started("done", "끝난 작업", [REQ, DEV]),
    ...asked,
    approved(2, REQ),
    reported(3, REQ, true),
    reported(4, DEV, true),
  ]);
  writeEvents("stopped", [
    started("stopped", "기다리다 그만둠"),
    ...asked,
    cancelled(2, REQ),
  ]);

  const data = dashboardData(project, new Date(at(10)));
  const waiting = Object.fromEntries(
    data.works.map((work) => [work.id, work.awaitingApproval]),
  );

  expect(waiting).toEqual({
    asked: true,
    approved: false,
    "asked-again": true,
    changed: true,
    fixing: false,
    skipped: false,
    reopened: false,
    done: false,
    stopped: false,
  });
});

test("보드는 열린 작업을 지금 단계의 칸에, 닫힌 작업을 끝남과 그만둠 칸에 둔다", () => {
  writeEvents("open-new", [started("open-new", "요구사항에 있다")]);
  writeEvents("open-early", [
    started("open-early", "설계에 먼저 들어감"),
    reported(3, REQ, true),
  ]);
  writeEvents("open-late", [
    started("open-late", "설계에 나중에 들어감"),
    reported(5, REQ, true),
  ]);
  writeEvents("open-skipped", [
    started("open-skipped", "설계를 건너뜀"),
    reported(4, REQ, true),
    {
      at: at(4),
      type: "stage-skipped",
      stage: "08-design",
      reason: "조건 없음",
    },
  ]);
  writeEvents("legacy", [
    started("legacy", "이 엔진에 없는 단계", [REQ, "07-old", DEV]),
    reported(2, REQ, true),
  ]);
  writeEvents("finished-a", [
    started("finished-a", "먼저 끝남", [REQ, DEV]),
    reported(1, REQ, true),
    reported(8, DEV, true),
  ]);
  writeEvents("finished-b", [
    started("finished-b", "나중에 끝남", [REQ, DEV]),
    reported(1, REQ, true),
    reported(9, DEV, true),
  ]);
  writeEvents("stopped", [started("stopped", "그만둠"), cancelled(6, REQ)]);

  const data = dashboardData(project, new Date(at(10)));
  const work = (id: string) => data.works.find((item) => item.id === id);

  expect(
    data.columns.map(({ kind, stage, title, works }) => ({
      kind,
      stage,
      title,
      works,
    })),
  ).toEqual([
    { kind: "stage", stage: REQ, title: "요구사항", works: ["open-new"] },
    {
      kind: "stage",
      stage: "08-design",
      title: "설계",
      works: ["open-late", "open-early"],
    },
    { kind: "stage", stage: DEV, title: "개발", works: ["open-skipped"] },
    { kind: "stage", stage: "11-verify", title: "검증", works: [] },
    { kind: "stage", stage: "12-features", title: "기능 지도", works: [] },
    { kind: "stage", stage: "07-old", title: "07-old", works: ["legacy"] },
    {
      kind: "completed",
      stage: null,
      title: "끝남",
      works: ["finished-b", "finished-a"],
    },
    { kind: "cancelled", stage: null, title: "그만둠", works: ["stopped"] },
  ]);
  // 지금 칸에 들어간 시각이다. 열린 작업은 지금 단계에 마지막으로 들어간 시각, 닫힌 작업은 닫힌 시각이다.
  expect(work("open-new")?.enteredAt).toBe(at(0));
  expect(work("open-late")?.enteredAt).toBe(at(5));
  expect(work("open-skipped")?.enteredAt).toBe(at(4));
  expect(work("finished-b")?.enteredAt).toBe(at(9));
  expect(work("stopped")?.enteredAt).toBe(at(6));
  expect(work("open-late")?.stage).toBe("08-design");
  expect(work("stopped")?.stage).toBe(REQ);
  expect(work("finished-a")?.stage).toBeNull();
});

test("작업이 많아도 칸마다 모든 작업을 최근 것부터 담는다. 나눠 보여 주는 것은 화면이 한다", () => {
  const ids = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, index) => `${prefix}-${index + 1}`);
  // 끝난 작업은 번호가 클수록 나중에 끝났다. 그만둔 작업도 같다.
  ids("done", 12).forEach((id, index) => {
    writeEvents(id, [
      started(id, "끝난 작업", [REQ, DEV]),
      reported(1, REQ, true),
      reported(10 + index, DEV, true),
    ]);
  });
  ids("stop", 7).forEach((id, index) => {
    writeEvents(id, [started(id, "그만둔 작업"), cancelled(30 + index, REQ)]);
  });
  ids("open", 8).forEach((id, index) => {
    writeEvents(id, [
      started(id, "열린 작업"),
      reported(40 + index, REQ, true),
    ]);
  });

  const data = dashboardData(project, new Date(at(59)));
  const column = (title: string) =>
    data.columns.find((item) => item.title === title)?.works;

  expect(data.works).toHaveLength(27);
  expect(column("설계")).toEqual(ids("open", 8).reverse());
  expect(column("끝남")).toEqual(ids("done", 12).reverse());
  expect(column("그만둠")).toEqual(ids("stop", 7).reverse());
});

const DESIGN = "08-design";
const VERIFY = "11-verify";
const FEATURES = "12-features";

function skipped(minute: number, stage = DESIGN) {
  return { at: at(minute), type: "stage-skipped", stage, reason: "조건 없음" };
}

function reopened(minute: number, from: string, target: string) {
  const reason = "설계 문서가 없다.";
  const type = "stage-reopened";
  return { at: at(minute), type, stage: from, target, reason, conditions: [4] };
}

test("필터에 쓰는 값: 실패한 보고는 작업 전체에서 세고, 설계 거침은 설계 단계가 완료일 때만이고, 기간은 마지막 기록 시각을 본다", () => {
  writeReopenedWork();
  // 요구사항에서 형식 검사가 실패한 뒤 넘어갔다. 지금 단계(개발)에는 실패한 보고가 없다.
  writeEvents("earlier-fail", [
    started("earlier-fail", "앞 단계에서 실패"),
    reported(1, REQ, false, [
      check("spec-format", false),
      check("approval", false),
    ]),
    reported(2, REQ, true),
    skipped(2),
  ]);
  writeEvents("approval-only", [
    started("approval-only", "승인 검사만 실패"),
    reported(1, REQ, false, ONLY_APPROVAL),
    requested(1, REQ),
  ]);
  writeEvents("designed-done", [
    started("designed-done", "설계를 거쳐 끝남"),
    reported(1, REQ, true),
    reported(2, DESIGN, true),
    reported(3, DEV, true),
    reported(4, VERIFY, true),
    reported(5, FEATURES, true),
  ]);
  // 설계를 건너뛰었다가 엔진이 다시 열었고, 그 뒤에 설계를 끝냈다.
  writeEvents("redesigned", [
    started("redesigned", "다시 열린 설계를 끝냄"),
    reported(1, REQ, true),
    skipped(1),
    reopened(2, DEV, DESIGN),
    reported(3, DESIGN, true),
  ]);
  writeEvents("old-four", [
    started("old-four", "단계가 넷인 예전 작업", [REQ, DEV, VERIFY, FEATURES]),
    reported(1, REQ, true),
    reported(2, DEV, true),
    reported(3, VERIFY, true),
    reported(4, FEATURES, true),
  ]);
  writeEvents("stopped", [started("stopped", "그만둠"), cancelled(6, REQ)]);

  const data = dashboardData(project, new Date(at(10)));
  const values = Object.fromEntries(
    data.works.map((work) => [
      work.id,
      {
        failedReports: work.failedReports,
        designed: work.designed,
        lastEventAt: work.lastEventAt,
      },
    ]),
  );
  const work = (id: string) => data.works.find((item) => item.id === id);

  expect(values).toEqual({
    // 요구사항의 형식 검사와 개발의 lint 검사가 실패했다. 설계는 다시 열려 진행 중이다.
    reopened: { failedReports: 2, designed: false, lastEventAt: at(7) },
    "earlier-fail": { failedReports: 1, designed: false, lastEventAt: at(2) },
    "approval-only": { failedReports: 0, designed: false, lastEventAt: at(1) },
    "designed-done": { failedReports: 0, designed: true, lastEventAt: at(5) },
    redesigned: { failedReports: 0, designed: true, lastEventAt: at(3) },
    "old-four": { failedReports: 0, designed: false, lastEventAt: at(4) },
    stopped: { failedReports: 0, designed: false, lastEventAt: at(6) },
  });
  // 카드에 쓰는 실패한 보고는 지금 단계에서 센 수라서 0이다. 필터는 작업 전체를 본다.
  expect(work("earlier-fail")?.stages.find((s) => s.id === DEV)).toMatchObject({
    status: "active",
    failedReports: 0,
  });
  expect(work("approval-only")?.awaitingApproval).toBe(true);
  // 닫힌 작업의 마지막 기록은 닫힌 사건이다.
  for (const id of ["designed-done", "old-four", "stopped"]) {
    expect(work(id)?.lastEventAt).toBe(work(id)?.endedAt ?? "");
  }
});

type Filter = {
  query: string;
  waiting: boolean;
  failed: boolean;
  designed: boolean;
  days: number | null;
};
type FilterFunctions = {
  filtering: (filter: Filter) => boolean;
  matches: (work: DashboardWork, filter: Filter, generated: number) => boolean;
};

// 브라우저 스크립트에 들어가는 거르기 함수의 글을 그대로 실행한다.
const { filtering, matches } = new Function(
  `${FILTER_SCRIPT}\nreturn { filtering: filtering, matches: matches };`,
)() as FilterFunctions;

const NONE: Filter = {
  query: "",
  waiting: false,
  failed: false,
  designed: false,
  days: null,
};
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse(at(0));

function daysAgo(days: number, minute = 0): string {
  return new Date(NOW - days * DAY + minute * 60_000).toISOString();
}

// 시각만 바꾼 사건이다.
function on(time: string, event: object): object {
  return { ...event, at: time };
}

test("보드의 필터는 켠 조건을 모두 만족하는 작업만 남긴다. 검색어는 글자 그대로 찾고, 기간은 만든 시각에서 센다", () => {
  writeEvents("add-login", [
    on(daysAgo(40), started("add-login", "로그인 화면 (안)")),
    on(
      daysAgo(2),
      reported(0, REQ, false, [
        check("spec-format", false),
        check("approval", false),
      ]),
    ),
    on(daysAgo(2, 1), reported(0, REQ, false, ONLY_APPROVAL)),
    on(daysAgo(2, 1), requested(0, REQ)),
  ]);
  writeEvents("pay-flow", [
    on(daysAgo(50), started("pay-flow", "결제 흐름")),
    ...[REQ, DESIGN, DEV, VERIFY, FEATURES].map((stage, index) =>
      on(daysAgo(3, index), reported(0, stage, true)),
    ),
  ]);
  writeEvents("skip-search", [
    on(daysAgo(25), started("skip-search", "검색 Search 칸")),
    on(daysAgo(21), reported(0, REQ, true)),
    on(daysAgo(21), skipped(0)),
    on(
      daysAgo(20),
      reported(0, DEV, false, [check("approval", true), check("lint", false)]),
    ),
    ...[DEV, VERIFY, FEATURES].map((stage, index) =>
      on(daysAgo(20, index + 1), reported(0, stage, true)),
    ),
  ]);
  writeEvents("idle", [on(daysAgo(10), started("idle", "멈춘 작업"))]);
  writeEvents("old-stop", [
    on(daysAgo(40), started("old-stop", "오래전에 그만둠")),
    on(daysAgo(31), cancelled(0, REQ)),
  ]);
  writeEvents("edge-stop", [
    on(daysAgo(9), started("edge-stop", "딱 7일 전에 그만둠")),
    on(daysAgo(7), cancelled(0, REQ)),
  ]);

  const data = dashboardData(project, new Date(NOW));
  const generated = Date.parse(data.generatedAt);
  const ids = (change: Partial<Filter>) =>
    data.works
      .filter((work) => matches(work, { ...NONE, ...change }, generated))
      .map((work) => work.id)
      .sort();
  const all = data.works.map((work) => work.id).sort();

  expect(filtering(NONE)).toBe(false);
  expect(filtering({ ...NONE, query: "   " })).toBe(false);
  expect(filtering({ ...NONE, days: 7 })).toBe(true);
  expect(ids({})).toEqual(all);
  expect(ids({ query: "   " })).toEqual(all);
  // 대소문자를 가리지 않고 작업 ID와 제목에서 찾는다.
  expect(ids({ query: "LOGIN" })).toEqual(["add-login"]);
  expect(ids({ query: "search" })).toEqual(["skip-search"]);
  expect(ids({ query: " 결제 " })).toEqual(["pay-flow"]);
  // 검색어를 정규식으로 쓰지 않는다.
  expect(ids({ query: "(안)" })).toEqual(["add-login"]);
  expect(ids({ query: ".*" })).toEqual([]);
  expect(ids({ waiting: true })).toEqual(["add-login"]);
  expect(ids({ failed: true })).toEqual(["add-login", "skip-search"]);
  expect(ids({ designed: true })).toEqual(["pay-flow"]);
  expect(ids({ waiting: true, failed: true })).toEqual(["add-login"]);
  expect(ids({ failed: true, designed: true })).toEqual([]);
  // 열린 작업은 시작한 지 오래되어도 마지막 기록이 최근이면 남는다. 딱 7일 전의 기록도 남는다.
  expect(ids({ days: 7 })).toEqual(["add-login", "edge-stop", "pay-flow"]);
  expect(ids({ days: 30 })).toEqual([
    "add-login",
    "edge-stop",
    "idle",
    "pay-flow",
    "skip-search",
  ]);
  expect(ids({ days: 7, failed: true })).toEqual(["add-login"]);
  expect(ids({ days: 30, query: "흐름", designed: true })).toEqual([
    "pay-flow",
  ]);
  const edge = data.works.find((work) => work.id === "edge-stop");
  if (edge === undefined) throw new Error("edge-stop이 없다.");
  const later = {
    ...edge,
    lastEventAt: new Date(NOW - 7 * DAY - 1).toISOString(),
  };
  expect(matches(later, { ...NONE, days: 7 }, generated)).toBe(false);
});

test("브라우저 스크립트는 테스트한 거르기 함수를 그대로 담는다", () => {
  startDeveloping(project, "add-login", "로그인");

  run(project, ["dashboard", "--no-open"]);
  const script = pageScript(readDashboard().html);

  expect(script).toContain(FILTER_SCRIPT);
  expect(script).toContain('setAttribute("aria-pressed"');
  expect(script).toContain('setAttribute("aria-live", "polite")');
  expect(script).toContain('label.htmlFor = "filter-query"');
  // 검색어는 정규식으로 바꾸지 않는다.
  expect(script).not.toMatch(/new RegExp|RegExp\(/);
});

test("다시 연 단계의 카드는 다시 연 시각부터 그 칸에 머문다", () => {
  writeReopenedWork();

  const [work] = dashboardData(project, new Date(at(10))).works;

  expect(work?.stage).toBe("08-design");
  expect(work?.enteredAt).toBe(at(7));
  expect(work?.awaitingApproval).toBe(false);
});

test("기록의 HTML 태그와 </script>는 데이터로만 들어가고 페이지의 태그가 되지 않는다", () => {
  writeHostileWork();

  const result = run(project, ["dashboard", "--no-open"]);
  const { html, data } = readDashboard();

  expect(result.code).toBe(0);
  // 페이지의 </script>는 데이터 블록과 스크립트를 닫는 두 개뿐이다.
  expect(html.match(/<\/script/gi)).toHaveLength(2);
  expect(html).not.toContain("<img");
  expect(html).not.toContain("<b>");
  expect(html).not.toContain("innerHTML");
  expect(html).toContain("\\u003c/script>\\u003cscript>window.hacked");
  expect(data.works[0]?.title).toBe(HOSTILE_TITLE);
  expect(data.works[0]?.entries[0]?.problems).toEqual([HOSTILE_PROBLEM]);
  // 콘텐츠 보안 정책은 이 페이지의 스크립트 하나만 실행하게 한다.
  const script = /<script>([^]*?)<\/script>/.exec(html)?.[1] ?? "";
  const hash = new Bun.CryptoHasher("sha256").update(script).digest("base64");
  expect(html).toContain(
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'`,
  );
  expect(script).toContain("textContent");
  expect(html).not.toMatch(/(?:src|href)=["']?(?:https?:)?\/\//i);
});

function pageScript(html: string): string {
  return /<script>([^]*?)<\/script>/.exec(html)?.[1] ?? "";
}

test("작업의 자세한 내용은 다이얼로그로 연다. 인라인 이벤트 처리기를 쓰지 않는다", () => {
  writeHostileWork();

  run(project, ["dashboard", "--no-open"]);
  const { html } = readDashboard();
  const script = pageScript(html);
  // 데이터 블록을 뺀 페이지다. 데이터에는 기록의 글이 그대로 들어 있다.
  const page = html.replace(
    /<script type="application\/json"[^]*?<\/script>/,
    "",
  );

  expect(script).toContain('el("dialog", "sheet")');
  expect(script).toContain("showModal()");
  expect(script).toContain(
    'setAttribute("aria-labelledby", "sheet-id sheet-title")',
  );
  expect(script).toContain('addEventListener("close", closed)');
  expect(script).not.toContain("#work-");
  expect(page).not.toMatch(/\son[a-z]+\s*=/i);
  expect(page).not.toMatch(/javascript:/i);
});

test("주소의 해시는 작업 ID 규칙에 맞는 모양만 작업 ID로 읽는다", () => {
  startDeveloping(project, "add-login", "로그인");

  run(project, ["dashboard", "--no-open"]);
  const script = pageScript(readDashboard().html);
  const source = /var WORK_HASH = \/(.+)\/;/.exec(script)?.[1] ?? "";
  const hash = new RegExp(source);

  // 엔진의 작업 ID 규칙이 바뀌면 브라우저 스크립트의 확인도 함께 바꾼다.
  expect(source).toBe(`^#work=(${WORK_ID.source.slice(1, -1)})$`);
  expect(hash.exec("#work=add-login")?.[1]).toBe("add-login");
  for (const bad of [
    "#work=Add-Login",
    "#work=add_login",
    "#work=%3Cimg%3E",
    "#work=../add-login",
    "#work=add-login/x",
    "#work=add-login%0A",
    `#work=${"a".repeat(41)}`,
    "#work=",
    "#work-1",
    "#add-login",
  ]) {
    expect(hash.test(bad)).toBe(false);
  }
});

test("보드는 보기 전용이다. 카드를 끌 수 있게 보이거나 끌기를 받는 코드가 없다", () => {
  startDeveloping(project, "add-login", "로그인");

  run(project, ["dashboard", "--no-open"]);
  const { html } = readDashboard();

  expect(html).toContain('setAttribute("draggable", "false")');
  expect(html).not.toMatch(/cursor:\s*(?:grab|move)/);
  expect(html).not.toMatch(/drag(?:start|over|end)|ondrop|"drop"/);
});

test("dashboard --no-open은 파일만 쓰고 열지 않는다. 기록을 바꾸거나 잠그지 않는다", () => {
  startDeveloping(project, "add-login", "로그인");
  const events = join(project, ".b58", "work", "add-login", "events.jsonl");
  const before = readFileSync(events, "utf8");

  const { code, json } = b58(project, "dashboard", "--no-open");

  expect(code).toBe(0);
  expect(json).toEqual({
    path: join(realpathSync(project), DASHBOARD),
    opened: false,
    reason: "--no-open 옵션을 받아서 열지 않았다.",
    works: { open: 1, completed: 0, cancelled: 0 },
    next: expect.stringContaining("b58 dashboard를 다시 실행한다"),
  });
  expect(readFileSync(events, "utf8")).toBe(before);
  expect(existsSync(join(project, ".b58", "work", "add-login", "lock"))).toBe(
    false,
  );
  expect(
    readFileSync(join(project, ".b58", "local", ".gitignore"), "utf8"),
  ).toBe("*\n");
  const { data } = readDashboard();
  expect(data.works.map((work) => work.progress)).toEqual(["개발 (3/5)"]);
});

// PATH를 bin 폴더 하나로 두고 b58 dashboard를 실행한다. 진짜 브라우저는 열지 않는다.
function dashboardWithPath(bin: string) {
  const result = spawnSync(process.execPath, [CLI, "dashboard"], {
    cwd: project,
    encoding: "utf8",
    env: { ...process.env, PATH: bin },
  });
  return { code: result.status, json: JSON.parse(result.stdout) };
}

test("파일을 여는 명령이 없거나 실패하면 열지 못했다고 알리고 명령은 성공한다", () => {
  b58(project, "start", "add-login", "--title", "로그인");
  const bin = mkdtempSync(join(tmpdir(), "b58-bin-"));

  const missing = dashboardWithPath(bin);
  for (const name of ["open", "xdg-open"]) {
    writeFileSync(join(bin, name), "#!/bin/sh\nexit 3\n", { mode: 0o755 });
  }
  const failing = dashboardWithPath(bin);
  rmSync(bin, { recursive: true, force: true });

  expect(missing.code).toBe(0);
  expect(missing.json.opened).toBe(false);
  expect(missing.json.reason).toEqual(expect.any(String));
  expect(missing.json.next).toContain("브라우저에서 path의 파일을 연다");
  expect(failing.code).toBe(0);
  expect(failing.json.opened).toBe(false);
  if (process.platform === "darwin" || process.platform === "linux") {
    expect(failing.json.reason).toContain("종료 코드 3");
  }
  expect(existsSync(join(project, DASHBOARD))).toBe(true);
});

test.if(process.platform === "darwin" || process.platform === "linux")(
  "파일을 여는 명령이 성공하면 대시보드 파일의 경로를 넘기고 열었다고 알린다",
  () => {
    b58(project, "start", "add-login", "--title", "로그인");
    const bin = mkdtempSync(join(tmpdir(), "b58-bin-"));
    const seen = join(bin, "seen.txt");
    for (const name of ["open", "xdg-open"]) {
      writeFileSync(join(bin, name), `#!/bin/sh\necho "$1" > "${seen}"\n`, {
        mode: 0o755,
      });
    }

    const { code, json } = dashboardWithPath(bin);
    const passed = readFileSync(seen, "utf8").trim();
    rmSync(bin, { recursive: true, force: true });

    expect(code).toBe(0);
    expect(json.opened).toBe(true);
    expect(json.reason).toBeNull();
    expect(passed).toBe(json.path);
    expect(json.next).toContain("브라우저에 대시보드를 열었다");
  },
);

test("작업이 없으면 대시보드와 status --text가 빈 화면을 보여 준다", () => {
  mkdirSync(join(project, ".b58"), { recursive: true });

  const { code, json } = b58(project, "dashboard", "--no-open");
  const { html, data } = readDashboard();

  expect(code).toBe(0);
  expect(json.works).toEqual({ open: 0, completed: 0, cancelled: 0 });
  expect(data.works).toEqual([]);
  expect(html).toContain("아직 작업이 없어요.");
  expect(textStatus()).toBe(
    "작업 0개: 열림 0, 끝남 0, 그만둠 0\n\n아직 작업이 없어요.",
  );
});

test("dashboard와 status --text는 진행 명령이 아니다. 훅이 세션의 작업으로 적지 않는다", () => {
  b58(project, "start", "add-login", "--title", "로그인");
  const session = { session_id: "session-view", stop_hook_active: false };

  const allowed = hook(project, "pre-tool-use", {
    ...session,
    tool_name: "Bash",
    tool_input: { command: "b58 dashboard && b58 status --text" },
  });
  const stopped = hook(project, "stop", { ...session, background_tasks: [] });

  expect(engineCalls("b58 dashboard --dir report")).toEqual([
    { name: "dashboard", work: null },
  ]);
  expect(allowed).toEqual({ code: 0, stdout: "", stderr: "" });
  expect(stopped).toEqual({ code: 0, stdout: "", stderr: "" });
});
