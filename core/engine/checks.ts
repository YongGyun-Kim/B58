import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { CommentsRun } from "./comments.ts";
import type { ConventionsRun } from "./conventions.ts";
import type { CheckDefinition, CommandCheck } from "./definitions.ts";
import type { DeclaredChangesRun, DesignFormatRun } from "./design.ts";
import { addedLines } from "./git.ts";
import { EngineError, isRecord, isStringArray } from "./errors.ts";
import type { FeatureMapRun } from "./features.ts";
import {
  RECORD_DIR,
  type DocumentRef,
  type Verdict,
  type WorkState,
} from "./record.ts";
import {
  AUTOMATED_TEST,
  checkSpec,
  sameDocuments,
  type Criterion,
  type Declaration,
  type Problem,
} from "./spec.ts";

const CHECK_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const SUMMARY_LIMIT = 4000;

export const VERIFIER_AGENT = "b58-verifier";
export const TEST_CHECK = "test";

const VERDICTLESS_REPORT_LIMIT = 2;
const PROBLEM_SUMMARY_LIMIT = 20;
// 요약으로 비교하지 못한 변경이 있을 때의 안내다. 에이전트가 "그대로"라고 말하지 않게 한다.
const UNLISTED_GUIDE =
  "changes.unlisted가 true면 목록에 없는 변경이 있을 수 있다. 그대로라고 쓰지 않고 changes.documents의 문서를 읽어 바뀐 부분을 직접 찾아 보여 준다.";
const ASK_FOR_DESIGN_APPROVAL = `출력의 review.design과 설계 문서를 설계 단계 지시문의 "승인을 요청하는 글" 순서로 사용자에게 보여 주고 승인을 요청한 뒤 멈춘다. review.changes에 요구사항 문서에서 바뀐 것이 있으면 먼저 보여 준다. 사용자가 승인하면 그 턴에서 b58 approve를 실행하고 이어서 b58 report를 실행한다. 사용자가 수정을 요청하면 문서를 고치고 b58 report를 다시 실행한다.`;
const ASK_FOR_APPROVAL = `출력의 review를 요구사항 단계 지시문의 "승인을 요청하는 글" 순서로 사용자에게 보여 주고 승인을 요청한 뒤 멈춘다. review.comments가 null이 아니면 review.comments.next대로 주석 규칙도 함께 묻는다. review.changes가 null이 아니면 앞에서 보여 준 문서에서 바뀐 것을 먼저 보여 준다. ${UNLISTED_GUIDE} 사용자가 승인하면 그 턴에서 b58 approve를 실행하고 이어서 b58 report를 실행한다. 사용자가 수정을 요청하면 문서를 고치고 b58 report를 다시 실행한다.`;
const ASK_FOR_REAPPROVAL = `출력의 review.changes에 있는, 승인한 문서에서 바뀐 것을 사용자에게 보여 주고 승인을 요청한 뒤 멈춘다. ${UNLISTED_GUIDE} changes가 null이면 review의 문서 전체 요약을 요구사항 단계 지시문의 "승인을 요청하는 글" 순서로 보여 준다. 사용자가 승인하면 그 턴에서 b58 approve를 실행하고 이어서 b58 report를 실행한다. 사용자가 수정을 요청하면 문서를 고치고 b58 report를 다시 실행한다.`;
const MISSING_TEST_COMMAND = `${AUTOMATED_TEST}로 확인하는 기준이 있는데 테스트 명령이 없다. package.json의 scripts.test를 만든다.`;
const LOCK_FILES: { file: string; manager: string }[] = [
  { file: "bun.lock", manager: "bun" },
  { file: "bun.lockb", manager: "bun" },
  { file: "pnpm-lock.yaml", manager: "pnpm" },
  { file: "yarn.lock", manager: "yarn" },
];
const SKIPPED_DIRS = new Set([
  "node_modules",
  ".git",
  RECORD_DIR,
  ".claude",
  "docs",
  "dist",
  "build",
  ".next",
  "coverage",
]);
const TEST_DIRS = new Set(["test", "tests", "__tests__", "e2e"]);
const TEST_FILE_NAME = /\.(?:test|spec)\./;
const MAX_TEST_FILE_BYTES = 4 * 1024 * 1024;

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

// 명령을 찾지 못한 검사다. 건너뛰면 통과이고, 명령이 꼭 있어야 하면 실패다.
export type MissingCommandRun = {
  id: string;
  command: null;
  passed: boolean;
  skipped?: true;
  exitCode: null;
  timedOut: false;
  error: null;
  reason: string;
};

export type VerificationRun = {
  id: string;
  builtin: "verification";
  passed: boolean;
  skipped?: true;
  exitCode: null;
  timedOut: false;
  error: null;
  needed: boolean;
  verdict: Verdict | null;
  verifiedAt: string | null;
  source: string | null;
  reason: string;
  next: string;
};

export type SpecFormatRun = {
  id: string;
  builtin: "spec-format";
  passed: boolean;
  exitCode: null;
  timedOut: false;
  error: null;
  documents: DocumentRef[];
  problems: Problem[];
  notChecked: string[];
  reason: string;
  next: string;
};

export type ApprovalStatus = "none" | "waiting" | "approved" | "changed";

export type ApprovalRun = {
  id: string;
  builtin: "approval";
  passed: boolean;
  exitCode: null;
  timedOut: false;
  error: null;
  status: ApprovalStatus;
  documents: DocumentRef[];
  requestedAt: string | null;
  approvedAt: string | null;
  reason: string;
  next: string;
};

export type CriteriaTestsRun = {
  id: string;
  builtin: "criteria-tests";
  passed: boolean;
  exitCode: null;
  timedOut: false;
  error: null;
  criteria: string[];
  // 기준마다 ID를 쓴 테스트 파일이다. 이 작업에서 바뀐 파일을 알면 그 파일만 센다.
  found: Record<string, string[]>;
  // found가 빈 기준 가운데, 이 작업에서 바뀌지 않은 테스트 파일에 ID가 있는 것이다.
  outside: Record<string, string[]>;
  missing: string[];
  problems: string[];
  testFiles: number;
  reason: string;
  next: string;
};

export type CheckRun =
  | CommandRun
  | MissingCommandRun
  | VerificationRun
  | SpecFormatRun
  | ApprovalRun
  | CriteriaTestsRun
  | FeatureMapRun
  | ConventionsRun
  | DesignFormatRun
  | DeclaredChangesRun
  | CommentsRun;

export type CommandPlan =
  | { id: string; title: string; command: string[] }
  | {
      id: string;
      title: string;
      command: null;
      skipped: boolean;
      reason: string;
    };

export const CONFIG_FILE = `${RECORD_DIR}/config.json`;

export function invalidConfig(root: string, problem: string): EngineError {
  return new EngineError(
    "config-invalid",
    `${join(root, CONFIG_FILE)}: ${problem}`,
    "설정 파일을 고친다.",
  );
}

// 프로젝트의 설정 파일이다. 파일이 없으면 null이다.
export function readConfig(root: string): Record<string, unknown> | null {
  const file = join(root, CONFIG_FILE);
  if (!existsSync(file)) return null;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw invalidConfig(root, "JSON으로 읽을 수 없다.");
  }
  if (!isRecord(data)) throw invalidConfig(root, "객체가 아니다.");
  return data;
}

export function readCommandOverrides(
  root: string,
  checks: Map<string, CheckDefinition>,
): Map<string, string[]> {
  const overrides = new Map<string, string[]>();
  const invalid = (problem: string) => invalidConfig(root, problem);
  const data = readConfig(root);
  if (data === null || data.checks === undefined) return overrides;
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

function readScripts(root: string): Record<string, unknown> {
  const file = join(root, "package.json");
  if (!existsSync(file)) return {};
  try {
    const data: unknown = JSON.parse(readFileSync(file, "utf8"));
    return isRecord(data) && isRecord(data.scripts) ? data.scripts : {};
  } catch {
    return {};
  }
}

export function packageManager(root: string): string {
  const lock = LOCK_FILES.find(({ file }) => existsSync(join(root, file)));
  return lock?.manager ?? "npm";
}

// 명령을 정하는 순서: .b58/config.json의 지정이나 정의의 command, detect의 첫 번째로 맞는 항목, 없음.
// config.json의 지정은 resolveStage가 command 자리에 넣는다.
export function planCommand(
  root: string,
  check: CommandCheck,
  automatedCriteria: boolean,
): CommandPlan {
  const { id, title } = check;
  if (check.command !== null) return { id, title, command: check.command };
  const reasons: string[] = [];
  for (const rule of check.detect) {
    if ("file" in rule) {
      if (existsSync(join(root, rule.file))) {
        return { id, title, command: rule.command };
      }
      reasons.push(`${rule.file} 파일이 없다.`);
      continue;
    }
    const script = readScripts(root)[rule.script];
    if (typeof script === "string" && script.trim() !== "") {
      return { id, title, command: [packageManager(root), "run", rule.script] };
    }
    reasons.push(`package.json에 scripts.${rule.script}가 없다.`);
  }
  if (id === TEST_CHECK && automatedCriteria) {
    return {
      id,
      title,
      command: null,
      skipped: false,
      reason: MISSING_TEST_COMMAND,
    };
  }
  return { id, title, command: null, skipped: true, reason: reasons.join(" ") };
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

export function runPlannedCheck(root: string, plan: CommandPlan): CheckRun {
  if (plan.command !== null) return runCheck(root, plan.id, plan.command);
  return {
    id: plan.id,
    command: null,
    passed: plan.skipped,
    ...(plan.skipped ? { skipped: true } : {}),
    exitCode: null,
    timedOut: false,
    error: null,
    reason: plan.reason,
  };
}

export function skipReason(run: CheckRun): string | null {
  return "skipped" in run && run.skipped === true ? run.reason : null;
}

function list(ids: string[]): string {
  return ids.join(", ");
}

function explainIncomplete(state: WorkState): string {
  const recorded = state.verification;
  const general =
    "검증 에이전트의 마지막 답에서 판정을 읽지 못했다. 판정 줄은 정확히 하나, 실행 확인 기준의 줄은 기준마다 정확히 하나 있어야 한다.";
  const details = [
    recorded !== null && recorded.missing.length > 0
      ? `줄이 없는 기준: ${list(recorded.missing)}.`
      : "",
    recorded !== null && recorded.duplicated.length > 0
      ? `줄이 두 개 이상인 기준: ${list(recorded.duplicated)}.`
      : "",
  ].filter(Boolean);
  return [general, ...details].join(" ");
}

function explainVerification(
  state: WorkState,
  needed: boolean,
): Pick<VerificationRun, "reason" | "next"> {
  const recorded = state.verification;
  const verdict = recorded?.verdict;
  if (verdict === "pass") {
    return { reason: "검증 에이전트가 통과로 판정했다.", next: "" };
  }
  if (verdict === "issues") {
    const failed = (recorded?.criteria ?? [])
      .filter((criterion) => criterion.result === "fail")
      .map((criterion) => criterion.id);
    const detail = failed.length > 0 ? ` 실패한 기준: ${list(failed)}.` : "";
    return {
      reason: `검증 에이전트가 문제를 찾았다.${detail}`,
      next: `증거 파일을 읽는다. 실패한 기준과, 승인받은 요구사항 안에서 고칠 수 있는 문제는 고친 뒤 새 검증 에이전트(${VERIFIER_AGENT})에게 넘기고, 그 에이전트가 끝난 뒤에 b58 report를 실행한다. 요구사항을 더하거나 바꿔야 하는 문제는 코드를 고치기 전에 사용자에게 한 번 묻는다. 사용자가 고치지 말라고 하거나 더한 요구사항을 승인하지 않으면 다시 묻지 않고, 검증 단계 지시문대로 문서의 "범위 밖"에 적어 다시 승인받는다.`,
    };
  }
  if (!needed) {
    return {
      reason:
        "판정 방법이 실행 확인인 기준이 없다. 검증 에이전트의 판정 없이 통과했다.",
      next: "",
    };
  }
  const reason =
    verdict === "incomplete"
      ? explainIncomplete(state)
      : "이 단계의 마지막 보고 뒤에 기록된 판정이 없다. 검증 에이전트에게 넘기지 않았거나, 검증 에이전트가 턴 상한에 닿아 판정 없이 멈췄다.";
  const reports = state.reportsWithoutVerdict + 1;
  if (reports >= VERDICTLESS_REPORT_LIMIT) {
    return {
      reason,
      // 엔진은 메인 에이전트가 검증 에이전트에게 넘겼는지 알 수 없다. 두 경우를 모두 적는다.
      next: `판정 없이 실패한 보고가 연속 ${reports}번이다. 검증 에이전트에게 넘겼는데도 판정이 없었으면 다시 넘기지 않고 사용자에게 보고하고 멈춘다. 아직 넘기지 않았으면 새 검증 에이전트(${VERIFIER_AGENT})에게 넘긴다.`,
    };
  }
  return {
    reason,
    next: `새 검증 에이전트(${VERIFIER_AGENT})에게 한 번만 넘기고, 그 에이전트가 끝난 뒤에 b58 report를 실행한다. 판정 없이 멈춘 에이전트는 이어서 시키지 않는다.`,
  };
}

// needed가 false면 실행 확인 기준이 없다. 이때는 판정 없이 통과한다. 검증 에이전트가 문제를 찾았으면 통과하지 않는다.
export function checkVerification(
  state: WorkState,
  id: string,
  needed: boolean,
): VerificationRun {
  const recorded = state.verification;
  const verdict = recorded?.verdict ?? null;
  const passed = needed ? verdict === "pass" : verdict !== "issues";
  return {
    id,
    builtin: "verification",
    passed,
    ...(passed && verdict !== "pass" ? { skipped: true } : {}),
    exitCode: null,
    timedOut: false,
    error: null,
    needed,
    verdict,
    verifiedAt: recorded?.at ?? null,
    source: recorded?.evidence ?? null,
    ...explainVerification(state, needed),
  };
}

// declarationRequired가 참이면 "바뀌는 곳"이 없을 때 문제로 본다. checkDeclared는 "바뀌는 곳"이 가리키는 입구를 본다.
export function checkSpecFormat(
  root: string,
  work: string,
  id: string,
  declarationRequired = false,
  checkDeclared: (declared: Declaration) => Problem[] = () => [],
): SpecFormatRun {
  const checked = checkSpec(root, work, declarationRequired);
  const { documents, notChecked, declared } = checked;
  const problems = [
    ...checked.problems,
    ...(declared === null ? [] : checkDeclared(declared)),
  ].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  const passed = problems.length === 0;
  return {
    id,
    builtin: "spec-format",
    passed,
    exitCode: null,
    timedOut: false,
    error: null,
    documents,
    problems,
    notChecked,
    reason: passed
      ? "형식 검사가 문제를 찾지 못했다."
      : `형식 검사가 문제 ${problems.length}개를 찾았다.`,
    next: passed
      ? ""
      : "problems의 문제를 문서에서 고친다. 문제마다 파일과 줄 번호가 있다.",
  };
}

export function approvalStatus(
  state: WorkState,
  documents: DocumentRef[],
): ApprovalStatus {
  const { approval, approvalRequest } = state;
  if (approval !== null && sameDocuments(approval.documents, documents)) {
    return "approved";
  }
  if (
    approvalRequest !== null &&
    sameDocuments(approvalRequest.documents, documents)
  ) {
    return "waiting";
  }
  return approval === null && approvalRequest === null ? "none" : "changed";
}

function explainApproval(
  state: WorkState,
  status: ApprovalStatus,
  ready: boolean,
  designStage: boolean,
): Pick<ApprovalRun, "reason" | "next"> {
  if (status === "approved") {
    return { reason: "사용자가 이 문서를 승인했다.", next: "" };
  }
  if (!ready) {
    return {
      reason: "다른 검사가 통과하지 않아서 엔진이 승인 요청을 기록하지 않았다.",
      next: "실패한 다른 검사의 문제를 먼저 고친다.",
    };
  }
  const ask = designStage
    ? ASK_FOR_DESIGN_APPROVAL
    : state.approval === null
      ? ASK_FOR_APPROVAL
      : ASK_FOR_REAPPROVAL;
  if (status === "waiting") {
    return { reason: "사용자의 승인을 기다리고 있다.", next: ask };
  }
  return {
    reason:
      status === "changed"
        ? "승인을 요청하거나 받은 뒤에 문서가 바뀌었다. 엔진이 바뀐 문서로 승인 요청을 다시 기록했다. 이전의 승인은 쓸 수 없다."
        : "사용자가 이 문서를 승인한 기록이 없다. 엔진이 승인 요청을 기록했다.",
    next: ask,
  };
}

// held는 승인을 받을 때까지 실행하지 않은 검사의 ID다. designStage가 참이면 설계 단계 지시문대로 승인을 요청하게 한다.
export function checkApproval(
  state: WorkState,
  id: string,
  documents: DocumentRef[],
  ready: boolean,
  held: string[],
  designStage = false,
): ApprovalRun {
  const status = approvalStatus(state, documents);
  const explained = explainApproval(state, status, ready, designStage);
  const heldNote =
    held.length > 0
      ? ` 승인을 받을 때까지 이 단계의 검사 ${list(held)}를 실행하지 않았다.`
      : "";
  return {
    id,
    builtin: "approval",
    passed: status === "approved",
    exitCode: null,
    timedOut: false,
    error: null,
    status,
    documents,
    requestedAt: state.approvalRequest?.at ?? null,
    approvedAt: state.approval?.at ?? null,
    reason: `${explained.reason}${heldNote}`,
    next: explained.next,
  };
}

// 테스트 파일은 경로에 test, tests, __tests__, e2e 폴더가 있거나 이름에 .test. 나 .spec.가 들어간 파일이다. path는 root에서 본 상대 경로다.
export function isTestFile(path: string): boolean {
  const parts = path.split("/");
  const name = parts.pop() ?? "";
  return parts.some((part) => TEST_DIRS.has(part)) || TEST_FILE_NAME.test(name);
}

export function listTestFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(join(root, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) walk(path);
      } else if (entry.isFile() && isTestFile(path)) {
        found.push(path);
      }
    }
  };
  walk("");
  return found.sort();
}

// FR1이 FR10과 NFR1에, AC1.1.1이 AC1.1.10에 맞지 않게 앞뒤의 경계를 본다.
function idPattern(id: string): RegExp {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![A-Za-z0-9])${escaped}(?![0-9]|\\.[0-9])`);
}

function readTestFile(root: string, path: string): string {
  try {
    const file = join(root, path);
    if (statSync(file).size > MAX_TEST_FILE_BYTES) return "";
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

// ID는 숫자로 끝난다. 숫자를 읽은 소리의 받침으로 목적격 조사를 고른다.
function objectParticle(id: string): string {
  return /[2459]$/.test(id) ? "를" : "을";
}

// changed는 이 작업에서 바뀐 파일이고 start는 이 작업의 변경을 계산하는 비교 기준이다. ID는 문서 안에서만 고유해서 다른 작업의 테스트 이름과 겹친다.
// 그래서 바뀐 파일에서, start를 알면 그 뒤에 더하거나 고친 줄에서만 찾는다. 앞 작업의 테스트가 같은 파일에 있는 일이 흔하기 때문이다.
// changed가 null이면 알 수 없으므로 모든 테스트 파일에서 찾는다.
export function checkCriteriaTests(
  root: string,
  id: string,
  criteria: Criterion[],
  changed: string[] | null,
  start: string | null = null,
): CriteriaTestsRun {
  const automated = criteria
    .filter((criterion) => criterion.method === AUTOMATED_TEST)
    .map((criterion) => criterion.id);
  const base = {
    id,
    builtin: "criteria-tests" as const,
    exitCode: null,
    timedOut: false as const,
    error: null,
    criteria: automated,
  };
  if (automated.length === 0) {
    return {
      ...base,
      passed: true,
      found: {},
      outside: {},
      missing: [],
      problems: [],
      testFiles: 0,
      reason: `판정 방법이 ${AUTOMATED_TEST}인 기준이 없다.`,
      next: "",
    };
  }
  const scope = changed === null ? null : new Set(changed);
  const all = listTestFiles(root).map((path) => ({
    path,
    text: readTestFile(root, path),
  }));
  const byLine = scope !== null && start !== null;
  const files = all
    .filter((file) => scope === null || scope.has(file.path))
    .map((file) =>
      byLine
        ? {
            path: file.path,
            text: addedLines(root, start, file.path) ?? file.text,
          }
        : file,
    );
  // 줄 단위로 볼 때는 바뀐 파일의 바뀌지 않은 줄에 있는 테스트도 다른 작업의 것이다.
  const others = byLine
    ? all
    : all.filter((file) => scope !== null && !scope.has(file.path));
  const containing = (
    list: { path: string; text: string }[],
    criterion: string,
  ): string[] => {
    const pattern = idPattern(criterion);
    return list
      .filter((file) => pattern.test(file.text))
      .map((file) => file.path);
  };
  const found: Record<string, string[]> = {};
  for (const criterion of automated) {
    found[criterion] = containing(files, criterion);
  }
  const missing = automated.filter(
    (criterion) => found[criterion]?.length === 0,
  );
  const outside: Record<string, string[]> = {};
  for (const criterion of missing) {
    const paths = containing(others, criterion);
    if (paths.length > 0) outside[criterion] = paths;
  }
  const passed = missing.length === 0;
  const where =
    scope === null
      ? "테스트 파일"
      : byLine
        ? "이 작업에서 더하거나 고친 테스트 코드"
        : "이 작업에서 바뀐 테스트 파일";
  const absent = byLine
    ? "이 작업에서 더하거나 고친 줄에 없다"
    : "이 작업에서 바뀐 파일에 없다";
  const note =
    scope === null
      ? " 이 작업에서 바뀐 파일을 알 수 없어서 모든 테스트 파일에서 찾았다."
      : "";
  return {
    ...base,
    passed,
    found,
    outside,
    missing,
    problems: missing.map((criterion) => {
      const head = `${criterion}${objectParticle(criterion)} 이름에 쓴 테스트가`;
      const paths = outside[criterion];
      return paths === undefined
        ? `${head} 없다.`
        : `${head} ${absent}. ${paths.join(", ")}의 테스트는 다른 작업의 테스트로 보인다. 이 작업에서 테스트를 쓰거나 고친다.`;
    }),
    testFiles: files.length,
    reason: passed
      ? `${AUTOMATED_TEST} 기준 ${automated.length}개가 모두 ${where}에 있다.${note}`
      : `${AUTOMATED_TEST} 기준 ${missing.length}개를 이름에 쓴 테스트가 ${where}에 없다.${note}`,
    next: passed
      ? ""
      : `problems의 기준마다 그 ID를 이름에 쓴 테스트를 만든다. 테스트 파일은 경로에 test, tests, __tests__, e2e 폴더가 있거나 이름에 .test. 나 .spec.가 들어간 파일이다.${scope === null ? "" : byLine ? " 이 작업에서 더하거나 고친 줄만 센다. 앞 작업의 테스트와 ID가 같아도 이 작업의 테스트를 따로 쓴다." : " 이 작업에서 더하거나 고친 파일만 센다."}`,
  };
}

export function summarizeOutput(run: CheckRun): unknown {
  if ("builtin" in run && run.builtin === "spec-format") {
    const { reason, next, problems } = run;
    return {
      reason,
      next,
      problemCount: problems.length,
      problems: problems.slice(0, PROBLEM_SUMMARY_LIMIT),
    };
  }
  if ("builtin" in run && run.builtin === "approval") {
    const { status, reason, next } = run;
    return { status, reason, next };
  }
  if ("builtin" in run && run.builtin === "criteria-tests") {
    const { reason, next, problems } = run;
    return { reason, next, problems: problems.slice(0, PROBLEM_SUMMARY_LIMIT) };
  }
  if (
    "builtin" in run &&
    (run.builtin === "feature-map" ||
      run.builtin === "conventions" ||
      run.builtin === "design-format")
  ) {
    const { reason, next, problems } = run;
    return {
      reason,
      next,
      problemCount: problems.length,
      problems: problems.slice(0, PROBLEM_SUMMARY_LIMIT),
    };
  }
  if ("builtin" in run && run.builtin === "declared-changes") {
    const { reason, next, problems, notChecked } = run;
    return {
      reason,
      next,
      problems: problems.slice(0, PROBLEM_SUMMARY_LIMIT),
      notChecked,
    };
  }
  if ("builtin" in run && run.builtin === "comments") {
    const { choice, reason, next, found, unread } = run;
    return {
      choice,
      reason,
      next,
      foundCount: found.length,
      found: found.slice(0, PROBLEM_SUMMARY_LIMIT),
      unread,
    };
  }
  if ("builtin" in run) {
    const { needed, verdict, reason, next, source } = run;
    return { needed, verdict, reason, next, source };
  }
  if (run.command === null) return { reason: run.reason };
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
