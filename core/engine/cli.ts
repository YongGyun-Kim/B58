#!/usr/bin/env bun
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import pkg from "../../package.json";
import { next, report, start, status } from "./commands.ts";
import { EngineError } from "./errors.ts";
import { findRoot, RECORD_DIR } from "./record.ts";

const USAGE = `b58 <명령> [옵션]

명령
  start <작업 ID> --title <제목>   작업을 시작하고 첫 단계의 지시문을 출력한다
  next                             현재 단계의 지시문을 출력한다
  report                           현재 단계의 검사를 실행한다. 모두 통과하면 다음 단계로 넘어간다
  status                           작업의 상태를 출력한다

옵션
  --work <작업 ID>   대상 작업. 열린 작업이 하나면 생략한다
  --dir <경로>       프로젝트 폴더. 생략하면 현재 폴더에서 위로 올라가며 ${RECORD_DIR} 폴더를 찾는다
  --version          엔진 버전을 출력한다
  --help             이 안내를 출력한다

종료 코드
  0  명령이 끝났다
  1  report의 검사가 실패해서 단계가 넘어가지 않았다
  2  명령을 실행하지 못했다`;

function print(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

function usageError(message: string): EngineError {
  return new EngineError("usage", message, "b58 --help로 사용법을 확인한다.");
}

function main(args: string[]): number {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      title: { type: "string" },
      work: { type: "string" },
      dir: { type: "string" },
      version: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.version) {
    console.log(pkg.version);
    return 0;
  }
  const [command, ...rest] = positionals;
  if (values.help || command === undefined || command === "help") {
    console.log(USAGE);
    return 0;
  }
  const base = resolve(values.dir ?? process.cwd());
  if (command === "start") {
    if (rest.length > 1) throw usageError("start는 작업 ID 하나만 받는다.");
    print(start(base, rest[0], values.title));
    return 0;
  }
  if (rest.length > 0) throw usageError(`${command}는 인자를 받지 않는다.`);
  const root = findRoot(base);
  if (command === "next" || command === "report" || command === "status") {
    if (root === null) {
      throw new EngineError(
        "no-record",
        `${base}와 그 상위 폴더에 ${RECORD_DIR} 폴더가 없다.`,
        "프로젝트 폴더에서 실행하거나 b58 start로 작업을 시작한다.",
      );
    }
    if (command === "next") print(next(root, values.work));
    if (command === "status") print(status(root, values.work));
    if (command === "report") {
      const result = report(root, values.work);
      print(result);
      return result.passed ? 0 : 1;
    }
    return 0;
  }
  throw usageError(`${command}는 없는 명령이다.`);
}

function fail(error: EngineError): void {
  const { code, message, next: nextAction } = error;
  console.error(
    JSON.stringify({ error: { code, message, next: nextAction } }, null, 2),
  );
  process.exitCode = 2;
}

try {
  process.exitCode = main(process.argv.slice(2));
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
