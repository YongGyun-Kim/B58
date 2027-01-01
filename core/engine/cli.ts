#!/usr/bin/env bun
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  approve,
  brief,
  cancel,
  next,
  report,
  start,
  status,
  statusTable,
} from "./commands.ts";
import { setCommentRule } from "./comments.ts";
import { dashboard } from "./dashboard.ts";
import { EngineError, isRecord } from "./errors.ts";
import { HOOK_NAMES, isHookName, runHook } from "./hooks.ts";
import { init } from "./init.ts";
import { findRoot, RECORD_DIR } from "./record.ts";
import { update } from "./update.ts";
import { VERSION } from "./version.ts";

const USAGE = `b58 <명령> [옵션]

명령
  start <작업 ID> --title <제목>   작업을 시작하고 첫 단계의 지시문을 출력한다
  next                             현재 단계의 지시문을 출력한다
  report                           현재 단계의 검사를 실행한다. 모두 통과하면 다음 단계로 넘어간다. 같은 검사가 거듭 실패해서
                                   판단이나 사용자의 답을 기다리는 작업이면 검사를 실행하지 않고 거부한다
  approve                          사용자가 승인한 것을 기록한다. 사용자가 승인 요청 뒤에 입력한 턴에서만 기록한다
  cancel --reason <이유>           열린 작업을 그만둔 것으로 기록하고 닫는다. 사용자가 작업을 시작한 뒤에
                                   입력한 턴에서만 기록한다. 바뀐 파일은 되돌리지 않고 출력에 알려 준다
  comments <off, new, all 중 하나>  프로젝트의 주석 규칙을 저장한다. off는 검사하지 않고, new는 작업이 새로 쓴 주석을 막고,
                                   all은 작업이 바꾼 파일에 이미 있는 주석도 막는다. 사용자가 마지막 report 뒤에 입력한 턴에서
                                   Claude Code가 실행한 것만 저장한다. 터미널에서 직접 실행하면 거부한다
  brief                            검증 에이전트와 판단 에이전트가 읽을 작업의 목적, 기준, 바뀐 파일, 바뀐 파일에 닿는 기능 지도,
                                   거듭 실패한 검사를 출력한다. 기록을 바꾸지 않는다
  status                           작업의 상태를 JSON으로 출력한다. --text를 주면 사람이 읽는 표를 출력한다
  dashboard                        모든 작업의 기록으로 HTML 파일 하나를 ${RECORD_DIR}/local/dashboard.html에 쓰고 브라우저로 연다.
                                   기록을 바꾸지 않는다. 서버를 띄우지 않는다
  init                             프로젝트에 Claude Code 연결부(스킬, 검증 에이전트, 판단 에이전트, 훅 등록)를 쓴다.
                                   웹 프로젝트에는 검증 CLI(tools/agent-app)도 설치한다
  hook <이름>                      하네스가 실행하는 훅이다. 표준 입력으로 훅 입력 JSON을 받는다
  update                           최신 릴리스로 엔진을 갱신한다

옵션
  --work <작업 ID>   next, report, approve, cancel, brief, status의 대상 작업. 열린 작업이 하나면 생략한다.
                     status는 생략하면 모든 작업을 출력한다
  --text             status가 JSON 대신 사람이 읽는 표를 출력한다
  --no-open          dashboard가 파일을 쓰기만 하고 브라우저로 열지 않는다
  --reason <이유>    cancel이 기록할 그만두는 이유. 비어 있으면 안 된다
  --dir <경로>       프로젝트 폴더. 생략하면 현재 폴더에서 위로 올라가며 ${RECORD_DIR} 폴더를 찾는다.
                     ${RECORD_DIR} 폴더가 없으면 start와 init은 git 저장소의 최상위 폴더에 만든다
  --check            update가 새 버전이 있는지 확인만 한다
  --version          엔진 버전을 출력한다
  --help             이 안내를 출력한다

훅 이름
  ${HOOK_NAMES.join(", ")}

종료 코드
  0  명령이 끝났다. report는 단계가 넘어갔거나, 고칠 것이 없고 사용자의 승인을 기다린다
  1  report의 검사가 문제를 찾았다. 문제를 고친 뒤 다시 실행한다
  2  명령을 실행하지 못했다

hook의 종료 코드는 Claude Code의 규약을 따른다
  0  통과시킨다. stop은 막을 때도 0이고 표준 출력에 decision을 쓴다
  1  훅을 실행하지 못했다. 하네스는 그대로 진행한다
  2  도구 호출을 거부한다. 이유는 표준 오류에 쓴다`;

const OPTIONS_BY_COMMAND: Record<string, string[]> = {
  start: ["title", "dir"],
  next: ["work", "dir"],
  report: ["work", "dir"],
  approve: ["work", "dir"],
  cancel: ["work", "reason", "dir"],
  comments: ["dir"],
  brief: ["work", "dir"],
  status: ["work", "text", "dir"],
  dashboard: ["no-open", "dir"],
  init: ["dir"],
  hook: [],
  update: ["check"],
};

const POSITIONALS_BY_COMMAND: Record<string, number> = {
  start: 1,
  comments: 1,
  hook: 1,
};

function print(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

function usageError(message: string): EngineError {
  return new EngineError("usage", message, "b58 --help로 사용법을 확인한다.");
}

function hook(name: string | undefined): number {
  try {
    if (!isHookName(name)) {
      throw new Error(`없는 훅이다: ${name ?? ""}. ${HOOK_NAMES.join(", ")}`);
    }
    const input: unknown = JSON.parse(readFileSync(0, "utf8"));
    if (!isRecord(input)) throw new Error("훅 입력이 JSON 객체가 아니다.");
    const result = runHook(name, input);
    if (result.stdout !== undefined) console.log(result.stdout);
    if (result.stderr !== undefined) console.error(result.stderr);
    return result.code;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`b58 hook을 실행하지 못했다: ${message}`);
    return 1;
  }
}

async function main(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      title: { type: "string" },
      work: { type: "string" },
      reason: { type: "string" },
      dir: { type: "string" },
      check: { type: "boolean" },
      text: { type: "boolean" },
      "no-open": { type: "boolean" },
      version: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.version) {
    console.log(VERSION);
    return 0;
  }
  const [command, ...rest] = positionals;
  if (values.help || command === undefined || command === "help") {
    console.log(USAGE);
    return 0;
  }
  const allowed = OPTIONS_BY_COMMAND[command];
  if (allowed === undefined) throw usageError(`없는 명령이다: ${command}`);
  const given = Object.keys(values).filter((name) => name !== "help");
  const refused = given.find((name) => !allowed.includes(name));
  if (refused !== undefined) {
    throw usageError(`${command} 명령은 --${refused} 옵션을 받지 않는다.`);
  }
  if (rest.length > (POSITIONALS_BY_COMMAND[command] ?? 0)) {
    throw usageError(`${command} 명령에 인자가 너무 많다.`);
  }

  if (command === "hook") return hook(rest[0]);
  if (command === "update") {
    print(await update(values.check === true));
    return 0;
  }
  const base = resolve(values.dir ?? process.cwd());
  if (command === "init") {
    print(init(base));
    return 0;
  }
  if (command === "start") {
    print(start(base, rest[0], values.title));
    return 0;
  }
  const root = findRoot(base);
  if (root === null) {
    throw new EngineError(
      "no-record",
      `이 폴더와 상위 폴더에 ${RECORD_DIR} 폴더가 없다. 폴더: ${base}`,
      "프로젝트 폴더에서 실행하거나 b58 start로 작업을 시작한다.",
    );
  }
  if (command === "report") {
    const result = report(root, values.work);
    print(result);
    return result.passed || result.waitingFor !== null ? 0 : 1;
  }
  if (command === "approve") {
    print(approve(root, values.work));
    return 0;
  }
  if (command === "cancel") {
    print(cancel(root, values.work, values.reason));
    return 0;
  }
  if (command === "comments") {
    print(setCommentRule(root, rest[0]));
    return 0;
  }
  if (command === "brief") {
    print(brief(root, values.work));
    return 0;
  }
  if (command === "dashboard") {
    print(dashboard(root, values["no-open"] !== true));
    return 0;
  }
  if (command === "status" && values.text === true) {
    console.log(statusTable(root, values.work));
    return 0;
  }
  print(
    command === "next" ? next(root, values.work) : status(root, values.work),
  );
  return 0;
}

function fail(error: EngineError): void {
  const { code, message, next: nextAction } = error;
  console.error(
    JSON.stringify({ error: { code, message, next: nextAction } }, null, 2),
  );
  process.exitCode = 2;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof EngineError) {
    fail(error);
  } else if (
    error instanceof TypeError &&
    "code" in error &&
    String(error.code).startsWith("ERR_PARSE_ARGS")
  ) {
    fail(usageError(error.message));
  } else {
    throw error;
  }
}
