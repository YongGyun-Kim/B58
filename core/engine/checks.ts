import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CheckDefinition } from "./definitions.ts";
import { EngineError, isRecord, isStringArray } from "./errors.ts";
import { RECORD_DIR, type Verdict, type WorkState } from "./record.ts";

const CHECK_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const SUMMARY_LIMIT = 4000;

export const VERIFIER_AGENT = "b58-verifier";

const VERDICTLESS_REPORT_LIMIT = 2;

export type CommandRun = {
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

export type VerificationRun = {
  id: string;
  builtin: "verification";
  passed: boolean;
  exitCode: null;
  timedOut: false;
  error: null;
  verdict: Verdict | null;
  verifiedAt: string | null;
  source: string | null;
  reason: string;
  next: string;
};

export type CheckRun = CommandRun | VerificationRun;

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
    const definition = checks.get(id);
    if (definition === undefined) {
      throw invalid(`정의되지 않은 검사가 있다: ${id}`);
    }
    if ("builtin" in definition) {
      throw invalid(
        `검사 ${id}는 엔진이 직접 판정한다. command로 바꿀 수 없다.`,
      );
    }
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
): CommandRun {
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

function explainVerification(
  state: WorkState,
): Pick<VerificationRun, "reason" | "next"> {
  const verdict = state.verification?.verdict;
  if (verdict === "pass") {
    return { reason: "검증 에이전트가 통과로 판정했다.", next: "" };
  }
  if (verdict === "issues") {
    return {
      reason: "검증 에이전트가 문제를 찾았다.",
      next: "증거 파일을 읽고 문제를 고친 뒤 새 검증 에이전트에게 넘긴다.",
    };
  }
  const reason =
    verdict === "incomplete"
      ? "검증 에이전트의 마지막 답에 판정 줄이 없거나 여러 개다."
      : "이 단계의 마지막 보고 뒤에 기록된 판정이 없다. 검증 에이전트에게 넘기지 않았거나, 검증 에이전트가 턴 상한에 닿아 판정 없이 멈췄다.";
  const reports = state.reportsWithoutVerdict + 1;
  if (reports >= VERDICTLESS_REPORT_LIMIT) {
    return {
      reason,
      next: `판정 없이 실패한 보고가 연속 ${reports}번이다. 검증 에이전트에게 다시 넘기지 않는다. 사용자에게 보고하고 멈춘다.`,
    };
  }
  return {
    reason,
    next: `새 검증 에이전트(${VERIFIER_AGENT})에게 한 번만 넘기고, 그 에이전트가 끝난 뒤에 b58 report를 실행한다. 판정 없이 멈춘 에이전트는 이어서 시키지 않는다.`,
  };
}

export function checkVerification(
  state: WorkState,
  id: string,
): VerificationRun {
  const recorded = state.verification;
  return {
    id,
    builtin: "verification",
    passed: recorded?.verdict === "pass",
    exitCode: null,
    timedOut: false,
    error: null,
    verdict: recorded?.verdict ?? null,
    verifiedAt: recorded?.at ?? null,
    source: recorded?.evidence ?? null,
    ...explainVerification(state),
  };
}

export function summarizeOutput(run: CheckRun): unknown {
  if ("builtin" in run) {
    const { verdict, reason, next, source } = run;
    return { verdict, reason, next, source };
  }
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
