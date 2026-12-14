import { afterEach, beforeEach, expect, test } from "bun:test";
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
import { basename, join } from "node:path";
import { VERIFIER_AGENT } from "../core/engine/checks.ts";
import { engineCalls, parseVerdict } from "../core/engine/hooks.ts";
import {
  b58,
  checkOf,
  CLI,
  hook,
  makeProject,
  REQUIREMENTS,
  run,
  RUN_STORIES,
  startDeveloping,
  useLintCommand,
  verifierStops,
} from "./helpers.ts";

const SESSION = "session-1";
const CHECKED =
  "- AC1.1.2: 통과. 틀린 비밀번호로 로그인을 요청하고 세션이 없는 것을 봤다";
const PASS = `판정: 통과\n\n기준\n${CHECKED}`;
const VERIFIER = { agent_id: "agent-verifier", agent_type: VERIFIER_AGENT };

let project = "";

function tool(name: string, toolInput: object, extra: object = {}) {
  return hook(project, "pre-tool-use", {
    session_id: SESSION,
    tool_name: name,
    tool_input: toolInput,
    ...extra,
  });
}

function bash(command: string, extra: object = {}) {
  return tool("Bash", { command }, extra);
}

function stops(extra: object = {}) {
  const result = hook(project, "stop", {
    session_id: SESSION,
    stop_hook_active: false,
    background_tasks: [],
    ...extra,
  });
  const decision = result.stdout === "" ? null : JSON.parse(result.stdout);
  return { ...result, decision };
}

function startWork(id = "add-login"): void {
  startDeveloping(project, id, "로그인", REQUIREMENTS, RUN_STORIES);
}

function reachVerify(id = "add-login"): void {
  startWork(id);
  b58(project, "report", "--work", id);
}

function events(id = "add-login"): { type: string; verdict?: string }[] {
  const file = join(project, ".b58", "work", id, "events.jsonl");
  return (
    readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      // 요구사항 단계의 사건과 설계 단계를 건너뛴 사건은 이 파일의 시험과 관계가 없다.
      .filter(
        (event) =>
          event.stage !== "05-requirements" && event.stage !== "08-design",
      )
  );
}

beforeEach(() => {
  project = makeProject();
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

test("기록 폴더의 파일을 고치는 도구 호출을 거부한다", () => {
  const config = join(project, ".b58", "config.json");

  const edit = tool("Edit", { file_path: config });
  const write = tool("Write", { file_path: ".b58/work/x/events.jsonl" });
  const upper = tool("Write", { file_path: join(project, ".B58", "a.json") });
  const notebook = tool("NotebookEdit", { notebook_path: config });

  for (const result of [edit, write, upper, notebook]) {
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("엔진만 쓴다");
    expect(result.stderr).toContain("b58 next");
  }
});

test("기록 폴더 밖의 파일은 통과시킨다", () => {
  const source = tool("Edit", { file_path: join(project, "src", "a.ts") });
  const lookalike = tool("Write", { file_path: ".b58-notes/a.md" });

  expect(source).toEqual({ code: 0, stdout: "", stderr: "" });
  expect(lookalike.code).toBe(0);
});

test("검증 에이전트가 프로젝트 안에 쓰는 파일 도구 호출을 거부한다", () => {
  const absolute = tool(
    "Write",
    { file_path: join(project, "check.mjs") },
    VERIFIER,
  );
  const relativePath = tool("Write", { file_path: "tmp/check.mjs" }, VERIFIER);
  const climbing = tool(
    "Write",
    { file_path: `../${basename(project)}/check.mjs` },
    VERIFIER,
  );
  const fromSubfolder = tool(
    "Write",
    { file_path: "../check.mjs" },
    { ...VERIFIER, cwd: join(project, "src") },
  );
  const edit = tool(
    "Edit",
    { file_path: join(project, "src", "a.ts") },
    VERIFIER,
  );
  const record = tool("Write", { file_path: ".b58/config.json" }, VERIFIER);

  for (const result of [
    absolute,
    relativePath,
    climbing,
    fromSubfolder,
    edit,
    record,
  ]) {
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(
      "검증 에이전트는 프로젝트의 파일을 만들거나 고치지 않는다",
    );
    expect(result.stderr).toContain("프로젝트 밖의 임시 폴더");
  }
});

test("검증 에이전트가 프로젝트 밖에 쓰는 임시 파일은 통과시킨다", () => {
  const temp = tool(
    "Write",
    { file_path: join(tmpdir(), "b58-check", "check.mjs") },
    VERIFIER,
  );
  const lookalike = tool(
    "Write",
    { file_path: `${project}-notes/check.mjs` },
    VERIFIER,
  );
  const relativePath = tool(
    "Write",
    { file_path: "../b58-check/check.mjs" },
    VERIFIER,
  );

  expect(temp).toEqual({ code: 0, stdout: "", stderr: "" });
  expect(lookalike.code).toBe(0);
  expect(relativePath.code).toBe(0);
});

test("검증 에이전트가 검증 CLI로 화면을 조작하는 셸 명령은 통과시킨다", () => {
  const commands = [
    "npm run app -- launch && npm run app -- doctor",
    `npm run app -- click 'role=button[name="추가"]'`,
    "APP_URL=http://localhost:5174 npm run app -- open /",
    "npm run app -- screenshot",
    "npm run app -- stop",
  ];

  for (const command of commands) {
    expect(bash(command, VERIFIER)).toEqual({
      code: 0,
      stdout: "",
      stderr: "",
    });
  }
});

test("메인 세션과 다른 하위 에이전트는 기록 폴더만 빼고 프로젝트에 쓴다", () => {
  const other = { agent_id: "agent-explore", agent_type: "Explore" };

  for (const extra of [{}, other]) {
    const source = tool(
      "Write",
      { file_path: join(project, "src", "a.ts") },
      extra,
    );
    const record = tool("Write", { file_path: ".b58/config.json" }, extra);

    expect(source).toEqual({ code: 0, stdout: "", stderr: "" });
    expect(record.code).toBe(2);
    expect(record.stderr).toContain("엔진만 쓴다");
  }
});

test("기록 폴더를 가리키는 셸 명령을 거부하고 읽는 방법을 알려 준다", () => {
  const remove = bash("rm -rf .b58/work");
  const redirect = bash(`echo '{}' > ${join(project, ".b58", "config.json")}`);
  const read = bash("cat ./.b58/config.json");

  for (const result of [remove, redirect, read]) {
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("Read 도구");
  }
  expect(bash("ls .b58-notes && git status").code).toBe(0);
});

test("메인 세션이 진행 명령을 실행하면 통과시키고 세션을 적어 둔다", () => {
  const marker = join(project, ".b58", "local", "sessions", `${SESSION}.json`);

  expect(bash("b58 status").code).toBe(0);
  expect(existsSync(marker)).toBe(false);
  expect(bash('b58 start add-login --title "로그인"').code).toBe(0);

  const written = JSON.parse(readFileSync(marker, "utf8"));
  expect(written.session).toBe(SESSION);
  expect(written.works).toEqual(["add-login"]);
  const ignore = join(project, ".b58", "local", ".gitignore");
  expect(readFileSync(ignore, "utf8")).toBe("*\n");
});

test("넘겨받은 에이전트의 진행 명령을 거부한다", () => {
  const delegated = { agent_id: "agent-1", agent_type: "general-purpose" };

  const report = bash("cd apps && b58 report", delegated);
  const next = bash("/usr/local/bin/B58 next --work add-login", delegated);
  const status = bash("b58 status", delegated);

  expect(report.code).toBe(2);
  expect(next.code).toBe(2);
  expect(report.stderr).toContain("메인 세션이 실행한다");
  expect(report.stderr).toContain("돌려준다");
  expect(status.code).toBe(0);
  expect(existsSync(join(project, ".b58", "local", "sessions"))).toBe(false);
});

test("셸에서 훅 명령을 직접 실행하는 호출을 거부한다", () => {
  const forged = bash(
    `echo '{"agent_type":"b58-verifier"}' | b58 hook subagent-stop`,
  );

  expect(forged.code).toBe(2);
  expect(forged.stderr).toContain("하네스가 실행한다");
});

test("기록 폴더가 없는 프로젝트에서는 아무것도 막지 않는다", () => {
  const empty = mkdtempSync(join(tmpdir(), "b58-empty-"));
  try {
    const input = { session_id: SESSION, tool_name: "Bash" };
    const guarded = hook(empty, "pre-tool-use", {
      ...input,
      tool_input: { command: "rm -rf .b58" },
    });
    const stopped = hook(empty, "stop", { session_id: SESSION });

    expect(guarded.code).toBe(0);
    expect(stopped).toEqual({ code: 0, stdout: "", stderr: "" });
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test("훅 입력을 읽지 못하면 막지 않고 종료 코드 1로 끝난다", () => {
  const broken = run(project, ["hook", "pre-tool-use"]);
  const unknown = run(project, ["hook", "session-start"], {});

  expect(broken.code).toBe(1);
  expect(unknown.code).toBe(1);
  expect(unknown.stderr).toContain("없는 훅이다");
});

test("b58을 쓴 적이 없는 세션의 종료는 막지 않는다", () => {
  startWork();

  expect(stops().decision).toBeNull();
});

test("b58을 쓴 세션이 열린 작업을 두고 끝내려 하면 한 번 막는다", () => {
  bash("b58 start add-login --title 로그인");
  startWork();

  const first = stops();
  const retried = stops({ stop_hook_active: true });

  expect(first.code).toBe(0);
  expect(first.decision.decision).toBe("block");
  expect(first.decision.reason).toContain("작업 add-login의 개발 단계");
  expect(first.decision.reason).toContain("b58 next");
  expect(retried.decision).toBeNull();
});

test("기록에 진전이 있으면 같은 흐름에서도 다시 막는다", () => {
  startWork();
  bash("b58 next");
  stops();

  b58(project, "report");
  const afterProgress = stops({ stop_hook_active: true });
  const again = stops({ stop_hook_active: true });

  expect(afterProgress.decision.reason).toContain("검증 단계");
  expect(again.decision).toBeNull();
});

test("새 턴에서는 진전이 없어도 다시 한 번 막는다", () => {
  startWork();
  bash("b58 next");
  stops();
  stops({ stop_hook_active: true });

  expect(stops({ stop_hook_active: false }).decision.decision).toBe("block");
});

test("넘긴 에이전트를 기다리는 동안에는 종료를 막지 않는다", () => {
  startWork();
  bash("b58 next");
  const subagent = { id: "t1", type: "subagent", status: "running" };
  const server = { id: "t2", type: "shell", status: "running" };
  const finished = { id: "t3", type: "subagent", status: "completed" };

  expect(stops({ background_tasks: [subagent] }).decision).toBeNull();
  expect(stops({ background_tasks: [finished] }).decision).not.toBeNull();
  expect(stops({ background_tasks: [server] }).decision).not.toBeNull();
});

test("열린 작업이 없으면 종료를 막지 않는다", () => {
  reachVerify();
  bash("b58 next");
  verifierStops(project, PASS);
  b58(project, "report");
  b58(project, "report");

  expect(stops().decision).toBeNull();
});

test("열린 작업이 여러 개면 작업 목록을 알려 준다", () => {
  startWork("add-login");
  startWork("fix-typo");
  bash("b58 next --work add-login && b58 report --work=fix-typo");

  expect(stops().decision.reason).toContain(
    "열린 작업이 2개 있다: add-login, fix-typo",
  );
});

test("이 세션이 다루지 않은 작업 때문에 종료를 막지 않는다", () => {
  startWork("old-work");
  bash("b58 start add-login --title 로그인");
  startWork("add-login");

  const mine = stops();
  b58(project, "report", "--work", "add-login");
  verifierStops(project, `판정: 통과\n작업: add-login\n${CHECKED}`);
  b58(project, "report", "--work", "add-login");
  b58(project, "report", "--work", "add-login");
  const afterMine = stops();

  expect(mine.decision.reason).toContain("작업 add-login의 개발 단계");
  expect(b58(project, "status").json.works[1].current).toBe("10-develop");
  expect(afterMine.decision).toBeNull();
});

test("작업을 지정하지 않은 진행 명령은 열린 작업이 하나일 때만 그 작업을 적는다", () => {
  startWork("add-login");
  startWork("fix-typo");

  bash("b58 next");

  expect(stops().decision).toBeNull();
});

test("기록이 깨져 있으면 종료를 막지 않는다", () => {
  startWork();
  bash("b58 next");
  const file = join(project, ".b58", "work", "add-login", "events.jsonl");
  appendFileSync(file, "깨진 줄\n");

  const result = stops();

  expect(result.code).toBe(1);
  expect(result.decision).toBeNull();
});

test("검증 에이전트의 통과 판정이 있어야 검증 단계가 통과한다", () => {
  reachVerify();

  const without = b58(project, "report");
  verifierStops(project, `판정: 통과\n작업: add-login\n\n기준\n${CHECKED}`);
  const directive = b58(project, "next").json;
  const passed = b58(project, "report");

  expect(without.code).toBe(1);
  const missing = checkOf(without.json, "verification");
  expect(missing.output?.verdict).toBeNull();
  expect(missing.output?.next).toContain("b58-verifier");
  expect(directive.checks.at(-1)).toEqual({
    id: "verification",
    title: "검증 에이전트의 판정",
    builtin: "verification",
  });
  expect(directive.verification.needed).toBe(true);
  expect(directive.verification.recorded.verdict).toBe("pass");
  expect(passed.code).toBe(0);
  expect(passed.json.nextStage).toBe("12-features");
  expect(events().map((event) => event.type)).toEqual([
    "work-started",
    "stage-reported",
    "stage-reported",
    "verification-recorded",
    "stage-reported",
  ]);
});

test("판정의 증거로 검증 에이전트의 마지막 답을 남긴다", () => {
  reachVerify();
  const message =
    "판정: 문제 있음\n\n기준\n- AC1.1.2: 실패. 로그인 버튼이 동작하지 않는다\n\n문제\n- 로그인 버튼이 동작하지 않는다";

  verifierStops(project, message);
  const { code, json } = b58(project, "report");

  expect(code).toBe(1);
  const check = checkOf(json, "verification");
  expect(check.output?.verdict).toBe("issues");
  expect(check.output?.next).toContain("새 검증 에이전트");
  const evidence = JSON.parse(
    readFileSync(join(project, String(check.output?.source)), "utf8"),
  );
  expect(evidence).toEqual({
    verdict: "issues",
    agent: "agent-verifier",
    message,
  });
});

test("판정 줄이 없는 결과는 판정으로 치지 않는다", () => {
  reachVerify();

  const output = () =>
    checkOf(b58(project, "report").json, "verification").output;
  verifierStops(project, "확인을 다 하지 못했다.");
  const first = output();
  verifierStops(project, `판정: 통과\n다시 보니\n판정: 문제 있음\n${CHECKED}`);
  const second = output();

  expect(first?.verdict).toBe("incomplete");
  expect(first?.next).toContain("한 번만 넘기고");
  expect(second?.verdict).toBe("incomplete");
  expect(second?.next).toContain("사용자에게 보고하고 멈춘다");
  expect(b58(project, "next").json.stage.id).toBe("11-verify");
});

test("판정 없이 실패한 보고가 연속 두 번이면 사용자에게 보고하라고 알린다", () => {
  reachVerify();
  const output = () =>
    checkOf(b58(project, "report").json, "verification").output;

  const first = output();
  const second = output();
  verifierStops(project, `판정: 문제 있음\n${CHECKED}`);
  const afterVerdict = output();
  const third = output();

  expect(first?.reason).toContain("턴 상한에 닿아 판정 없이 멈췄다");
  expect(first?.next).toContain("한 번만 넘기고");
  expect(first?.next).toContain("이어서 시키지 않는다");
  expect(second?.next).toBe(
    "판정 없이 실패한 보고가 연속 2번이다. 검증 에이전트에게 넘겼는데도 판정이 없었으면 다시 넘기지 않고 사용자에게 보고하고 멈춘다. 아직 넘기지 않았으면 새 검증 에이전트(b58-verifier)에게 넘긴다.",
  );
  expect(afterVerdict?.verdict).toBe("issues");
  expect(third?.next).toContain("한 번만 넘기고");
});

test("승인이 실패해서 판정 검사를 건너뛴 보고는 판정 없는 보고로 세지 않는다", () => {
  reachVerify();
  verifierStops(
    project,
    `판정: 문제 있음\n\n기준\n${CHECKED}\n\n문제\n- 탭 두 개로 열면 할 일이 지워진다`,
  );
  const issues = checkOf(b58(project, "report").json, "verification").output;
  const docs = join(project, "docs", "work", "add-login", "requirements.md");
  writeFileSync(
    docs,
    REQUIREMENTS.replace(
      "## 결정\n\n없음",
      [
        "## 결정",
        "",
        "- D7. 탭 두 개로 열면 나중에 저장한 탭의 할 일을 앞의 것과 합친다.",
        "  - 이유: 한 탭이 다른 탭의 할 일을 지우지 않는다.",
        "  - 근거: 시작값",
        "  - 버린 선택지: 나중 탭이 덮어쓴다. 할 일이 지워진다.",
      ].join("\n"),
    ),
  );
  const changed = b58(project, "report");
  writeFileSync(docs, REQUIREMENTS);

  const reverted = checkOf(b58(project, "report").json, "verification").output;

  expect(issues?.verdict).toBe("issues");
  expect(changed.json.waitingFor).toBe("approval");
  expect(
    changed.json.checks.map((check: { id: string }) => check.id),
  ).not.toContain("verification");
  expect(reverted?.verdict).toBeNull();
  expect(reverted?.next).toContain("한 번만 넘기고");
  expect(reverted?.next).not.toContain("연속");
});

test("문제 있음 판정의 안내는 요구사항을 바꿔야 하는 문제를 사용자에게 한 번만 묻게 한다", () => {
  reachVerify();
  verifierStops(
    project,
    `판정: 문제 있음\n\n기준\n${CHECKED}\n\n문제\n- 탭 두 개로 열면 할 일이 지워진다`,
  );

  const next = checkOf(b58(project, "report").json, "verification").output
    ?.next;

  expect(next).toContain(
    "승인받은 요구사항 안에서 고칠 수 있는 문제는 고친 뒤",
  );
  expect(next).toContain("새 검증 에이전트(b58-verifier)에게 넘기고");
  expect(next).toContain(
    "요구사항을 더하거나 바꿔야 하는 문제는 코드를 고치기 전에 사용자에게 한 번 묻는다",
  );
  expect(next).toContain("다시 묻지 않고");
});

test("검증 단계가 아닌 단계의 실패한 보고는 판정 없는 보고로 세지 않는다", () => {
  startWork();
  writeFileSync(join(project, "lint-fails"), "");
  b58(project, "report");
  b58(project, "report");

  const [work] = b58(project, "status").json.works;

  expect(work.current).toBe("10-develop");
  expect(work.reportsWithoutVerdict).toBe(0);
});

test("실패한 보고 뒤에는 그 앞의 판정을 쓰지 않는다", () => {
  reachVerify();
  verifierStops(project, PASS);
  writeFileSync(join(project, "lint-fails"), "");
  const lintFailed = b58(project, "report");
  rmSync(join(project, "lint-fails"));

  const stale = b58(project, "report");

  expect(checkOf(lintFailed.json, "lint").passed).toBe(false);
  expect(checkOf(lintFailed.json, "verification").passed).toBe(true);
  expect(stale.code).toBe(1);
  expect(checkOf(stale.json, "verification").output?.verdict).toBeNull();
});

test("검사를 실행하는 동안 판정이 기록되면 보고를 다시 실행하게 한다", async () => {
  reachVerify();
  const slowLint = `import { writeFileSync } from "node:fs";
writeFileSync("lint-started", "");
await new Promise((done) => setTimeout(done, 800));
`;
  writeFileSync(join(project, "slow-lint.mjs"), slowLint);
  useLintCommand(project, [process.execPath, "slow-lint.mjs"]);

  const reporting = Bun.spawn([process.execPath, CLI, "report"], {
    cwd: project,
    stdout: "pipe",
    stderr: "pipe",
  });
  while (!existsSync(join(project, "lint-started"))) await Bun.sleep(20);
  verifierStops(project, PASS);
  const code = await reporting.exited;
  const error = JSON.parse(await new Response(reporting.stderr).text()).error;
  const retried = b58(project, "report");

  expect(code).toBe(2);
  expect(error.code).toBe("record-changed");
  expect(error.next).toContain("b58 report를 다시 실행한다");
  expect(retried.code).toBe(0);
  expect(events().map((event) => event.type)).toEqual([
    "work-started",
    "stage-reported",
    "verification-recorded",
    "stage-reported",
  ]);
});

test("검증 에이전트가 아닌 에이전트의 종료는 기록하지 않는다", () => {
  reachVerify();

  const result = hook(project, "subagent-stop", {
    agent_id: "agent-2",
    agent_type: "general-purpose",
    last_assistant_message: "판정: 통과",
  });

  expect(result).toEqual({ code: 0, stdout: "", stderr: "" });
  expect(events()).toHaveLength(2);
});

test("검증 단계가 아닌 작업에는 판정을 기록하지 않는다", () => {
  startWork();

  verifierStops(project, "판정: 통과");

  expect(events()).toHaveLength(1);
});

test("검증 단계의 작업이 여러 개면 답에 적힌 작업에 기록한다", () => {
  reachVerify("add-login");
  reachVerify("fix-typo");

  verifierStops(project, PASS);
  verifierStops(project, `**판정:** 통과\n- 작업: \`fix-typo\`\n${CHECKED}`);

  expect(events("add-login")).toHaveLength(2);
  expect(events("fix-typo").at(-1)?.verdict).toBe("pass");
});

test("답에 적힌 작업이 검증 단계의 작업이 아니면 기록하지 않는다", () => {
  reachVerify("add-login");

  verifierStops(project, "판정: 통과\n작업: other-work");

  expect(events("add-login")).toHaveLength(2);
});

test("설정 파일로 검증 검사를 명령으로 바꿀 수 없다", () => {
  mkdirSync(join(project, ".b58"), { recursive: true });
  writeFileSync(
    join(project, ".b58", "config.json"),
    JSON.stringify({ checks: { verification: { command: ["true"] } } }),
  );

  const { code, json } = b58(project, "start", "add-login", "--title", "x");

  expect(code).toBe(2);
  expect(json.error.code).toBe("config-invalid");
});

test("명령 자리에 있는 b58의 하위 명령과 대상 작업을 찾는다", () => {
  const names = (command: string) =>
    engineCalls(command).map((call) => call.name);

  expect(names("b58 next")).toEqual(["next"]);
  expect(names("cd a && B58 --dir . report; b58 status")).toEqual([
    "report",
    "status",
  ]);
  expect(names('"/opt/bin/b58" hook stop')).toEqual(["hook"]);
  expect(names("echo x | CI=1 ./bin/b58 hook stop")).toEqual(["hook"]);
  expect(names("echo b58-next && ./web58 next")).toEqual([]);
  expect(names('git commit -m "fix: b58 hook과 b58 report 수정"')).toEqual([]);
  expect(engineCalls('b58 start hook --title "next report"')).toEqual([
    { name: "start", work: "hook" },
  ]);
  expect(engineCalls("b58 --work fix-typo report")).toEqual([
    { name: "report", work: "fix-typo" },
  ]);
  expect(engineCalls("b58 next --work=add-login")).toEqual([
    { name: "next", work: "add-login" },
  ]);
  expect(engineCalls("b58 start --title x")).toEqual([
    { name: "start", work: null },
  ]);
});

test("마지막 답에서 판정 줄을 정확히 하나 찾을 때만 판정으로 읽는다", () => {
  expect(parseVerdict("판정: 통과")).toMatchObject({
    verdict: "pass",
    work: null,
  });
  expect(parseVerdict("## 판정: 문제 있음\n작업: add-login")).toMatchObject({
    verdict: "issues",
    work: "add-login",
  });
  expect(parseVerdict("판정은 통과다").verdict).toBe("incomplete");
  expect(parseVerdict("판정: 통과할 것 같다").verdict).toBe("incomplete");
  expect(parseVerdict("").verdict).toBe("incomplete");
});

test("기준의 줄은 장식과 전각 쌍점을 허용하고 판정할 기준만 읽는다", () => {
  const parsed = parseVerdict(
    [
      "**판정:** 통과",
      "- `AC1.1.1`： **통과**. ./bin/login 실행 뒤 `src/__tests__/a.ts`를 봤다",
      "- AC1.1.10: 확인 못 함 - 브라우저가 없다",
      "- AC1.1.3: 실패. 판정할 기준이 아니다",
      "- AC1.1.1이 통과할 것 같다",
    ].join("\n"),
    ["AC1.1.1", "AC1.1.10"],
  );

  expect(parsed).toEqual({
    verdict: "pass",
    work: null,
    criteria: [
      {
        id: "AC1.1.1",
        result: "pass",
        note: "./bin/login 실행 뒤 src/__tests__/a.ts를 봤다",
      },
      { id: "AC1.1.10", result: "unverified", note: "브라우저가 없다" },
    ],
    missing: [],
    duplicated: [],
    outOfScope: [],
    problems: [],
  });
  expect(
    parseVerdict("판정: 통과\n- AC1.1.1: 통과할 것 같다", ["AC1.1.1"]),
  ).toMatchObject({ verdict: "incomplete", missing: ["AC1.1.1"] });
});

test("범위 밖 변경 제목 아래의 목록을 읽는다", () => {
  const none = parseVerdict("판정: 통과\n\n범위 밖 변경\n- 없음");
  const listed = parseVerdict(
    [
      "판정: 통과",
      "",
      "## 범위 밖 변경",
      "",
      "- `src/__tests__/a.ts`를 지웠다",
      "* **package.json**의 버전을 올렸다",
      "",
      "다음 글",
      "- 목록이 아니다",
    ].join("\n"),
  );

  expect(none.outOfScope).toEqual([]);
  expect(listed.outOfScope).toEqual([
    "src/__tests__/a.ts를 지웠다",
    "package.json의 버전을 올렸다",
  ]);
});

// 검증 에이전트 정의의 "마지막 답의 형식"과 같은 순서다. "참고"는 판정에 넣지 않는다.
const WITH_NOTES = [
  "판정: 통과",
  "작업: add-login",
  "",
  "기준",
  CHECKED,
  "",
  "문제",
  "- 없음",
  "",
  "범위 밖 변경",
  "- 없음",
  "",
  "참고",
  "- 탭 두 개로 열면 한 탭이 할 일을 덮어쓴다. 범위 밖에 적힌 것이다",
  "- 변경 전부터 로그인 화면의 글자가 잘린다",
].join("\n");

test("참고 구역은 판정, 기준, 범위 밖 변경을 바꾸지 않는다", () => {
  const parsed = parseVerdict(WITH_NOTES, ["AC1.1.2"]);
  const withOutOfScope = parseVerdict(
    WITH_NOTES.replace(
      "범위 밖 변경\n- 없음",
      "범위 밖 변경\n- package.json의 버전을 올렸다",
    ),
    ["AC1.1.2"],
  );

  expect(parsed).toEqual({
    verdict: "pass",
    work: "add-login",
    criteria: [
      {
        id: "AC1.1.2",
        result: "pass",
        note: "틀린 비밀번호로 로그인을 요청하고 세션이 없는 것을 봤다",
      },
    ],
    missing: [],
    duplicated: [],
    outOfScope: [],
    problems: [],
  });
  expect(withOutOfScope.outOfScope).toEqual(["package.json의 버전을 올렸다"]);
});

test("참고 구역이 있는 통과 판정으로 검증 단계를 마친다", () => {
  reachVerify();
  verifierStops(project, WITH_NOTES);

  const { code, json } = b58(project, "report");

  expect(code).toBe(0);
  expect(checkOf(json, "verification").passed).toBe(true);
  expect(json.passed).toBe(true);
  expect(events().at(-2)).toMatchObject({
    type: "verification-recorded",
    verdict: "pass",
    outOfScope: [],
  });
});

test("문제 구역의 항목을 문제 하나씩 읽고 들여 쓴 줄은 그 문제에 잇는다", () => {
  const parsed = parseVerdict(
    [
      "판정: **문제 있음**",
      "작업: add-login",
      "",
      "기준",
      CHECKED,
      "",
      "## **문제**:",
      "",
      "- 화면을 열어 둔 채 달이 바뀌면 지난달 합계가 그대로 보인다",
      "  1. 1월 31일 23시 59분에 화면을 연다",
      "  2. 1분 기다린다",
      "",
      "* `src/total.ts`의 합계가 음수로 나온다",
      "",
      "범위 밖 변경",
      "- 없음",
      "",
      "참고",
      "- 변경 전부터 로그인 화면의 글자가 잘린다",
    ].join("\n"),
  );

  expect(parsed.verdict).toBe("issues");
  expect(parsed.problems).toEqual([
    "화면을 열어 둔 채 달이 바뀌면 지난달 합계가 그대로 보인다\n1. 1월 31일 23시 59분에 화면을 연다\n2. 1분 기다린다",
    "src/total.ts의 합계가 음수로 나온다",
  ]);
});

test("문제 구역이 없음이거나 없으면 문제는 빈 목록이다", () => {
  expect(parseVerdict(WITH_NOTES).problems).toEqual([]);
  expect(parseVerdict(`판정: 통과\n\n기준\n${CHECKED}`).problems).toEqual([]);
  expect(parseVerdict("").problems).toEqual([]);
  expect(parseVerdict("판정: 문제 있음\n문제 있음").problems).toEqual([]);
});

test("예전 형식의 판정 글에서도 문제를 읽는다", () => {
  const ended = parseVerdict(
    "판정: 문제 있음\n\n문제\n- 타이머가 시작하지 않는다\n\n범위 밖 변경\n- 없음",
  );
  const last = parseVerdict(
    "판정: 문제 있음\n- AC1.1.2: 실패. 세션이 남았다\n\n문제\n- 세션이 남는다\n  - 로그아웃 뒤에 새로 고친다",
  );

  expect(ended.problems).toEqual(["타이머가 시작하지 않는다"]);
  expect(last.problems).toEqual(["세션이 남는다\n- 로그아웃 뒤에 새로 고친다"]);
});

test("b58 brief를 엔진 명령으로 읽는다", () => {
  expect(engineCalls("b58 brief --work report")).toEqual([
    { name: "brief", work: "report" },
  ]);
});

test("작업 줄 끝의 마침표와 백틱은 작업 ID로 읽지 않는다", () => {
  for (const line of [
    "작업: add-login.",
    "작업: `add-login`.",
    "**작업**: add-login 。",
  ]) {
    expect([line, parseVerdict(`판정: 통과\n${line}`).work]).toEqual([
      line,
      "add-login",
    ]);
  }
});

test("한글 경로의 유니코드 정규화가 달라도 기록 폴더와 프로젝트를 지킨다", () => {
  const parent = mkdtempSync(join(tmpdir(), "b58-norm-"));
  const root = join(parent, "프로젝트".normalize("NFC"));
  try {
    mkdirSync(join(root, ".b58"), { recursive: true });
    const decomposed = root.normalize("NFD");
    expect(decomposed).not.toBe(root);
    const write = (path: string, extra: object = {}) =>
      hook(root, "pre-tool-use", {
        session_id: SESSION,
        tool_name: "Write",
        tool_input: { file_path: path },
        ...extra,
      });

    const record = write(join(decomposed, ".b58", "config.json"));
    const verifier = write(join(decomposed, "check.mjs"), VERIFIER);
    const reversed = hook(root, "pre-tool-use", {
      session_id: SESSION,
      cwd: decomposed,
      tool_name: "Write",
      tool_input: { file_path: join(root, ".b58", "config.json") },
    });

    expect(record.code).toBe(2);
    expect(record.stderr).toContain("엔진만 쓴다");
    expect(verifier.code).toBe(2);
    expect(verifier.stderr).toContain("검증 에이전트는");
    // 정규화가 다른 cwd는 macOS의 파일 시스템에서만 같은 폴더다. Linux에서는 없는 폴더라서 지킬 프로젝트를 찾지 못한다.
    if (process.platform === "darwin") expect(reversed.code).toBe(2);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
