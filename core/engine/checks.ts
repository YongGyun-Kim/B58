import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CheckDefinition } from "./definitions.ts";
import { EngineError, isRecord, isStringArray } from "./errors.ts";
import { RECORD_DIR } from "./record.ts";

const CHECK_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const SUMMARY_LIMIT = 4000;

export type CheckRun = {
  id: string;
  command: string[];
  passed: boolean;
  exitCode: number | null;
  timedOut: boolean;
  error: string | null;
  durationMs: number;
  stdout: string;
  stderr: string;
};

export function readCommandOverrides(
  root: string,
  checks: Map<string, CheckDefinition>,
): Map<string, string[]> {
  const overrides = new Map<string, string[]>();
  const file = join(root, RECORD_DIR, "config.json");
  if (!existsSync(file)) return overrides;
  const invalid = (problem: string) =>
    new EngineError(
      "config-invalid",
      `${file}: ${problem}`,
      "설정 파일을 고친다.",
    );
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw invalid("JSON으로 읽을 수 없다.");
  }
  if (!isRecord(data)) throw invalid("객체가 아니다.");
  if (data.checks === undefined) return overrides;
  if (!isRecord(data.checks)) throw invalid("checks가 객체가 아니다.");
  for (const [id, value] of Object.entries(data.checks)) {
    if (!checks.has(id)) throw invalid(`정의되지 않은 검사가 있다: ${id}`);
    if (
      !isRecord(value) ||
      !isStringArray(value.command) ||
      value.command.length === 0
    ) {
      throw invalid(`검사 ${id}의 command가 문자열 배열이 아니다.`);
    }
    overrides.set(id, value.command);
  }
  return overrides;
}

export function runCheck(
  root: string,
  id: string,
  command: string[],
): CheckRun {
  const [file = "", ...args] = command;
  const startedAt = Date.now();
  const result = spawnSync(file, args, {
    cwd: root,
    encoding: "utf8",
    timeout: CHECK_TIMEOUT_MS,
    maxBuffer: MAX_OUTPUT_BYTES,
  });
  const timedOut =
    result.error !== undefined && "code" in result.error
      ? result.error.code === "ETIMEDOUT"
      : false;
  const error = result.error === undefined ? null : result.error.message;
  return {
    id,
    command,
    passed: result.status === 0 && error === null,
    exitCode: result.status ?? null,
    timedOut,
    error,
    durationMs: Date.now() - startedAt,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

export function summarizeOutput(run: CheckRun): unknown {
  const stdout = run.stdout.trim();
  if (stdout.length <= SUMMARY_LIMIT) {
    try {
      return JSON.parse(stdout);
    } catch {
      // JSON이 아니면 아래에서 글로 요약한다.
    }
  }
  const text = [stdout, run.stderr.trim()].filter(Boolean).join("\n");
  if (text.length <= SUMMARY_LIMIT) return text;
  const half = SUMMARY_LIMIT / 2;
  return `${text.slice(0, half)}\n…(가운데를 줄였다. 전체는 증거 파일에 있다)…\n${text.slice(-half)}`;
}
