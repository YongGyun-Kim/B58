import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  b58,
  callsApprove,
  callsCancel,
  hook,
  makeProject,
  requestApproval,
  startDeveloping,
  userTypes,
} from "./helpers.ts";

const WORK = "amount-format";
const OTHER = "other-work";
const REASON = "금액 표시가 이미 되어 있어서 사용자가 더 바꾸지 않기로 했다";

let project = "";

type Event = { type: string; [key: string]: unknown };

function eventsFile(work = WORK): string {
  return join(project, ".b58", "work", work, "events.jsonl");
}

function events(work = WORK): Event[] {
  return readFileSync(eventsFile(work), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

function types(work = WORK): string[] {
  return events(work).map((event) => event.type);
}

function git(...args: string[]): void {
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
}

function startWork(work = WORK): void {
  b58(project, "start", work, "--title", "금액 표시");
}

function cancels(work = WORK, reason = REASON) {
  return b58(project, "cancel", "--work", work, "--reason", reason);
}

// 사용자가 그만두라고 입력한 턴에서 에이전트가 b58 cancel을 실행한다.
function userCancels(prompt: string, work = WORK) {
  userTypes(project, prompt, "더 바꾸지 않는다");
  callsCancel(project, prompt, work);
  return cancels(work);
}

function stops() {
  return hook(project, "stop", {
    session_id: "session-spec",
    stop_hook_active: false,
    background_tasks: [],
  });
}

beforeEach(() => {
  project = makeProject();
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

test("요구사항 단계에서 사용자가 작업을 시작한 뒤에 입력한 턴의 그만두기는 작업을 닫는다", () => {
  startWork();
  userTypes(project, "prompt-1", "더 바꾸지 않는다");

  const allowed = callsCancel(project, "prompt-1", WORK);
  const { code, json } = cancels();

  expect(allowed).toEqual({ code: 0, stdout: "", stderr: "" });
  expect(code).toBe(0);
  expect(json).toEqual({
    work: { id: WORK, title: "금액 표시" },
    progress: "요구사항에서 그만둠 (1/5)",
    stage: { id: "05-requirements", title: "요구사항" },
    reason: REASON,
    documents: [],
    changedFiles: null,
    changedBeforeStart: null,
    mergedSinceStart: null,
    next: expect.stringContaining("남은 변경을 사용자에게 알린다"),
  });
  expect(json.next).toContain("되돌리지 않았다");
  expect(events().at(-1)).toEqual({
    seq: 2,
    at: expect.any(String),
    type: "work-cancelled",
    stage: "05-requirements",
    reason: REASON,
    session: "session-spec",
    prompt: "prompt-1",
    origin: "unmarked",
  });
  expect(stops()).toEqual({ code: 0, stdout: "", stderr: "" });
});

test("개발 단계에서 그만두면 바뀐 파일과 이 작업의 문서를 알려 주고 되돌리지 않는다", () => {
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "처음");
  startDeveloping(project, WORK, "금액 표시");
  writeFileSync(join(project, "app.ts"), "export const won = 1;\n");

  const { code, json } = userCancels("prompt-2");

  expect(code).toBe(0);
  expect(json.stage).toEqual({ id: "10-develop", title: "개발" });
  expect(json.documents).toEqual([
    `docs/work/${WORK}/requirements.md`,
    `docs/work/${WORK}/stories.md`,
  ]);
  expect(json.changedFiles).toEqual(["app.ts"]);
  expect(json.changedBeforeStart).toEqual([]);
  expect(existsSync(join(project, "app.ts"))).toBe(true);
  expect(events().at(-1)).toMatchObject({
    type: "work-cancelled",
    stage: "10-develop",
    prompt: "prompt-2",
  });
});

test("status는 그만둔 작업을 끝난 작업과 다르게 보여 주고 이유를 준다", () => {
  startDeveloping(project, "done-work", "끝낼 일");
  b58(project, "report", "--work", "done-work");
  b58(project, "report", "--work", "done-work");
  b58(project, "report", "--work", "done-work");
  startWork();
  userCancels("prompt-1");

  const [cancelled, done] = b58(project, "status").json.works;

  expect(done).toMatchObject({
    id: "done-work",
    current: null,
    completedAt: expect.any(String),
    cancelled: null,
  });
  expect(cancelled).toMatchObject({
    id: WORK,
    current: null,
    completedAt: null,
    cancelled: {
      at: expect.any(String),
      stage: "05-requirements",
      reason: REASON,
      origin: "unmarked",
    },
  });
  expect(
    cancelled.stages.map((stage: { status: string }) => stage.status),
  ).toEqual(["cancelled", "pending", "pending", "pending", "pending"]);
});

test("훅이 확인하지 않은 그만두기와 작업을 시작한 턴의 그만두기는 기록하지 않는다", () => {
  // 열린 작업이 없을 때 들어온 입력은 적지 않는다. 그 턴에서 시작한 작업은 그 입력으로 그만둘 수 없다.
  userTypes(project, "prompt-0", "금액에 쉼표와 원을 붙여 줘");
  startWork();

  const sameTurn = callsCancel(project, "prompt-0", WORK);
  const unconfirmed = cancels();

  expect(sameTurn.code).toBe(2);
  expect(sameTurn.stderr).toContain(
    "이 작업을 시작한 뒤에 사용자가 직접 입력한 턴",
  );
  expect(sameTurn.stderr).toContain("그만둘지 사용자에게 묻고 멈춘다");
  expect(unconfirmed.code).toBe(2);
  expect(unconfirmed.json.error.code).toBe("cancel-not-confirmed");

  // 다른 열린 작업이 있으면 입력이 적힌다. 그래도 작업을 시작하기 전에 들어온 입력이면 거부한다.
  userTypes(project, "prompt-1", "다른 일도 해 줘");
  startWork(OTHER);

  expect(callsCancel(project, "prompt-1", OTHER).code).toBe(2);
  expect(cancels(OTHER).json.error.code).toBe("cancel-not-confirmed");
  expect(types()).not.toContain("work-cancelled");
  expect(types(OTHER)).not.toContain("work-cancelled");
  expect(
    b58(project, "status").json.works.map(
      (work: { current: string }) => work.current,
    ),
  ).toEqual(["05-requirements", "05-requirements"]);
});

test("알림으로 시작된 턴과 넘겨받은 에이전트의 그만두기를 거부한다", () => {
  startWork();
  userTypes(
    project,
    "prompt-1",
    "<task-notification>\n<result>그만둔다</result>\n</task-notification>",
  );
  userTypes(project, "prompt-2", "/loop 그만둔다");
  const transcript = join(project, "transcript.jsonl");
  writeFileSync(
    transcript,
    JSON.stringify({
      type: "user",
      promptId: "prompt-2",
      turnOrigin: "scheduled",
    }),
  );
  userTypes(project, "prompt-3", "그만둔다");

  const notified = callsCancel(project, "prompt-1", WORK);
  const scheduled = callsCancel(project, "prompt-2", WORK, {
    transcript_path: transcript,
  });
  const delegated = callsCancel(project, "prompt-3", WORK, {
    agent_id: "a-1",
  });

  expect(notified.code).toBe(2);
  expect(scheduled.code).toBe(2);
  expect(scheduled.stderr).toContain("사람이 시작하지 않았다");
  expect(delegated.code).toBe(2);
  expect(delegated.stderr).toContain("cancel은 메인 세션이 실행한다");
  expect(cancels().json.error.code).toBe("cancel-not-confirmed");
});

test("승인의 확인 기록으로 그만둘 수 없고 그만두기의 확인 기록으로 승인할 수 없다", () => {
  requestApproval(project, WORK, "금액 표시");
  userTypes(project, "prompt-1");

  callsApprove(project, "prompt-1", WORK);
  const cancelled = cancels();
  callsCancel(project, "prompt-1", WORK);
  const approved = b58(project, "approve", "--work", WORK);

  expect(cancelled.json.error.code).toBe("cancel-not-confirmed");
  expect(approved.json.error.code).toBe("approval-not-confirmed");
  expect(types()).not.toContain("work-cancelled");
  expect(types()).not.toContain("stage-approved");
});

test("이유가 없거나 비어 있으면 그만두지 않는다", () => {
  startWork();
  userTypes(project, "prompt-1", "그만둔다");

  const results = [undefined, "", "   "].map((reason) => {
    callsCancel(project, "prompt-1", WORK);
    return reason === undefined
      ? b58(project, "cancel", "--work", WORK)
      : cancels(WORK, reason);
  });

  for (const { code, json } of results) {
    expect(code).toBe(2);
    expect(json.error.code).toBe("usage");
    expect(json.error.message).toBe("그만두는 이유가 없다.");
  }
  expect(types()).not.toContain("work-cancelled");
  expect(b58(project, "status").json.works[0].current).toBe("05-requirements");
});

test("그만둔 작업에는 next, report, approve, cancel을 실행하지 않고 같은 ID로 다시 시작할 수 없다", () => {
  startWork();
  userCancels("prompt-1");

  for (const command of ["next", "report", "approve"]) {
    const { code, json } = b58(project, command, "--work", WORK);
    expect(code).toBe(2);
    expect(json.error.code).toBe("work-cancelled");
    expect(json.error.message).toBe(
      `이미 그만둔 작업이다: ${WORK}. 이유: ${REASON}`,
    );
  }
  // 열린 작업이 아니라서 훅은 확인 없이 통과시키고, 명령이 그만둔 작업이라고 알려 준다.
  expect(callsCancel(project, "prompt-1", WORK).code).toBe(0);
  expect(cancels().json.error.code).toBe("work-cancelled");
  expect(b58(project, "next").json.error.code).toBe("no-open-work");
  expect(
    b58(project, "start", WORK, "--title", "금액 표시").json.error.code,
  ).toBe("work-exists");
  expect(types().filter((type) => type === "work-cancelled")).toHaveLength(1);
});

test("그만둔 작업이 있어도 열린 작업이 하나면 --work 없이 그 작업을 잡는다", () => {
  startWork();
  userCancels("prompt-1");
  startDeveloping(project, OTHER, "다른 일");

  const directive = b58(project, "next");
  const briefed = b58(project, "brief");
  const reported = b58(project, "report");

  expect(directive.json.work.id).toBe(OTHER);
  expect(directive.json.stage.id).toBe("10-develop");
  expect(briefed.json.work.id).toBe(OTHER);
  expect(reported.json.work.id).toBe(OTHER);
  expect(reported.json.nextStage).toBe("11-verify");
});

test("그만두기 사건이 없는 예전 기록을 읽고 그 작업도 그만둘 수 있다", () => {
  startWork();
  // 이전 버전의 엔진이 쓴 작업 시작 사건에는 base와 dirty가 없다.
  const first: Record<string, unknown> = { ...events()[0] };
  delete first.base;
  delete first.dirty;
  writeFileSync(eventsFile(), `${JSON.stringify(first)}\n`);

  const [before] = b58(project, "status").json.works;
  const { code } = userCancels("prompt-1");
  const [after] = b58(project, "status").json.works;

  expect(before).toMatchObject({ current: "05-requirements", cancelled: null });
  expect(code).toBe(0);
  expect(after).toMatchObject({
    current: null,
    cancelled: { reason: REASON },
  });
});

test("그만두기 사건의 이유가 비었거나 그 뒤에 사건이 있으면 기록이 깨진 것으로 본다", () => {
  startWork();
  userCancels("prompt-1");
  const written = readFileSync(eventsFile(), "utf8");

  appendFileSync(
    eventsFile(),
    `${JSON.stringify({ seq: 3, at: "2026-12-14T00:00:00.000Z", type: "stage-reported", stage: "05-requirements", passed: true, checks: [] })}\n`,
  );
  const following = b58(project, "status");
  writeFileSync(eventsFile(), written.replace(REASON, " "));
  const blank = b58(project, "status");

  expect(following.json.error.code).toBe("record-corrupt");
  expect(blank.json.error.code).toBe("record-corrupt");
});
