import { builtinCheckIds } from "./definitions.ts";
import type { AdviceRecorded, StageReported, Verdict } from "./record.ts";

// 같은 검사가 거듭 실패한 작업의 상태다. 저장하지 않고 작업 기록의 사건에서 계산한다.

export const ADVISOR_AGENT = "b58-advisor";
// 검사 하나가 이만큼 실패하면 판단 에이전트에게 넘긴다. 두 번 고쳐 본 뒤다. 재지 않은 시작값이다.
export const FAILURES_BEFORE_ADVICE = 3;
// 판단을 받은 뒤 검사 하나가 이만큼 더 실패하면 멈춘다. 재지 않은 시작값이다.
export const FAILURES_AFTER_ADVICE = 2;
const UNREADABLE_LIMIT = 2;
const RETRY_STAGES = ["10-develop", "11-verify"];
const ADVICES = ["retry", "redesign", "ask", "unreadable"] as const;

export type Advice = (typeof ADVICES)[number];

export type RetryStatus =
  "counting" | "needs-advice" | "retrying" | "needs-user";

export type CheckFailures = {
  id: string;
  count: number;
  // 판단을 받은 뒤에 실패한 수다. 판단을 받기 전에는 0이다.
  sinceAdvice: number;
  reports: { at: string; evidence: string }[];
};

export type RetryState = {
  status: RetryStatus;
  // 판단 대기나 멈춤을 시작한 사건이다. 다른 상태에서는 null이다.
  since: { seq: number; at: string } | null;
  failures: CheckFailures[];
  advice: Omit<AdviceRecorded, "seq" | "type" | "agent"> | null;
  unreadable: number;
};

export type StuckCheck = { id: string; count: number };

export type ParsedAdvice = Pick<
  AdviceRecorded,
  "advice" | "cause" | "attempt" | "check"
> & { work: string | null };

export type RetryOutput = {
  status: RetryStatus;
  stuck: StuckCheck[];
  advice: Omit<ParsedAdvice, "work"> | null;
  remaining: number | null;
  next: string;
};

export const ADVICE_LABELS: Record<Advice, string> = {
  retry: "다시 시도",
  redesign: "설계로 돌아가기",
  ask: "사용자에게 묻기",
  unreadable: "읽지 못함",
};

const ADVICE_LINE =
  /^판단\s*[:：]\s*(다시\s*시도|설계로\s*돌아가기|사용자에게\s*묻기)\s*\.?$/;
const WORK_LINE = /^작업\s*[:：]\s*(\S+?)[\s.。]*$/;
const SECTION_TITLE =
  /^[\s>#]*(원인|다음\s*시도|확인\s*방법|참고)\s*[:：]?\s*$/;
const DECORATION = /\*\*|`/g;
const LINE_PREFIX = /^[\s>#-]+/;
const LIST_MARKER = /^\s*(?:[-*+]|\d+[.)])\s+/;
const EMPTY_ITEM = /^(없음\.?)?$/;

export function isAdvice(value: unknown): value is Advice {
  return ADVICES.some((advice) => advice === value);
}

export function newRetry(): RetryState {
  return {
    status: "counting",
    since: null,
    failures: [],
    advice: null,
    unreadable: 0,
  };
}

// 승인을 기다리는 것과 검증 판정이 없는 것은 고친 결과가 실패한 것이 아니라서 세지 않는다.
function countedFailures(event: StageReported, verdict: Verdict) {
  if (!RETRY_STAGES.includes(event.stage)) return [];
  const approval = builtinCheckIds("approval");
  const verification = builtinCheckIds("verification");
  return event.checks.filter(
    (check) =>
      !check.passed &&
      check.skipped !== true &&
      !approval.has(check.id) &&
      !(verification.has(check.id) && verdict === "incomplete"),
  );
}

export function afterFailedReport(
  retry: RetryState,
  event: StageReported,
  verdict: Verdict,
): RetryState {
  const failures = [...retry.failures];
  const advised = retry.status === "retrying" ? 1 : 0;
  for (const { id, evidence } of countedFailures(event, verdict)) {
    const index = failures.findIndex((item) => item.id === id);
    const known = failures[index];
    const counted: CheckFailures = {
      id,
      count: (known?.count ?? 0) + 1,
      sinceAdvice: (known?.sinceAdvice ?? 0) + advised,
      reports: [...(known?.reports ?? []), { at: event.at, evidence }],
    };
    if (known === undefined) failures.push(counted);
    else failures[index] = counted;
  }
  const since = { seq: event.seq, at: event.at };
  if (
    retry.status === "counting" &&
    failures.some((item) => item.count >= FAILURES_BEFORE_ADVICE)
  ) {
    return { ...retry, failures, status: "needs-advice", since };
  }
  if (
    retry.status === "retrying" &&
    failures.some((item) => item.sinceAdvice >= FAILURES_AFTER_ADVICE)
  ) {
    return { ...retry, failures, status: "needs-user", since };
  }
  return { ...retry, failures };
}

export function afterAdvice(
  retry: RetryState,
  event: AdviceRecorded,
): RetryState {
  if (retry.status !== "needs-advice") return retry;
  const { seq, type, agent, ...advice } = event;
  const since = { seq, at: event.at };
  if (event.advice === "ask") {
    return { ...retry, advice, status: "needs-user", since };
  }
  if (event.advice === "unreadable") {
    const unreadable = retry.unreadable + 1;
    return unreadable < UNREADABLE_LIMIT
      ? { ...retry, advice, unreadable }
      : { ...retry, advice, unreadable, status: "needs-user", since };
  }
  return { ...retry, advice, status: "retrying", since: null };
}

export function afterResume(retry: RetryState): RetryState {
  return retry.since === null ? retry : newRetry();
}

function stuckFailures(retry: RetryState): CheckFailures[] {
  if (retry.status === "counting") return [];
  return retry.failures.filter(
    (item) =>
      item.count >= FAILURES_BEFORE_ADVICE ||
      item.sinceAdvice >= FAILURES_AFTER_ADVICE,
  );
}

export function stuckChecks(retry: RetryState): StuckCheck[] {
  return stuckFailures(retry).map(({ id, count }) => ({ id, count }));
}

export function stuckReports(retry: RetryState) {
  return stuckFailures(retry).map(({ id, count, reports }) => ({
    id,
    count,
    reports,
  }));
}

export function describeStuck(checks: StuckCheck[]): string {
  return `${checks.map(({ id, count }) => `${id} ${count}번`).join(", ")} 실패`;
}

function remainingFailures(retry: RetryState): number | null {
  if (retry.status !== "retrying") return null;
  const most = Math.max(0, ...retry.failures.map((item) => item.sinceAdvice));
  return FAILURES_AFTER_ADVICE - most;
}

function adviceGuide(work: string, retry: RetryState): string {
  const wait = `끝나면 b58 next --work ${work}를 실행해서 판단을 읽는다. 판단이 기록될 때까지 b58 report는 거부된다.`;
  if (retry.unreadable > 0) {
    return `판단 에이전트의 답에서 판단을 읽지 못했다. 새 ${ADVISOR_AGENT} 에이전트에게 한 번 더 넘긴다. 넘기는 글에는 작업 ID(${work})와 지금까지 해 본 시도만 쓴다. ${wait}`;
  }
  return `같은 검사가 거듭 실패했다(${describeStuck(stuckChecks(retry))}). 더 고치지 말고 ${ADVISOR_AGENT} 에이전트에게 넘긴다. 넘기는 글에는 작업 ID(${work})와 지금까지 해 본 시도만 쓴다. 원인 짐작은 쓰지 않는다. ${wait} 넘겼는데 판단이 기록되지 않았으면 새 ${ADVISOR_AGENT} 에이전트에게 한 번만 더 넘기고, 또 없으면 사용자에게 보고하고 멈춘다.`;
}

function userGuide(retry: RetryState): string {
  const why =
    retry.advice?.advice === "ask"
      ? "판단 에이전트가 사용자에게 물어야 한다고 판단했다."
      : retry.advice?.advice === "unreadable"
        ? `판단 에이전트의 답을 ${UNREADABLE_LIMIT}번 읽지 못했다.`
        : `판단을 받은 뒤에도 같은 검사가 ${FAILURES_AFTER_ADVICE}번 더 실패했다.`;
  return `작업이 멈춤 상태다(${describeStuck(stuckChecks(retry))}). ${why} 더 고치지 않는다. 막힌 검사, 해 본 시도, 판단의 원인을 사용자에게 보고하고 무엇을 정해야 하는지 물은 뒤 멈춘다. 사용자가 답하면 그 턴에서 답을 반영하고 b58 report를 실행한다. 그 전의 b58 report는 거부된다.`;
}

function retryGuide(retry: RetryState, redesign: boolean): string {
  const limit = `같은 검사가 ${remainingFailures(retry)}번 더 실패하면 작업이 멈춘다.`;
  return redesign
    ? `판단 에이전트가 설계로 돌아가라고 판단했다. retry.advice의 원인과 다음 시도에 맞춰 설계 문서를 고친다. b58 report를 실행해서 사용자에게 다시 승인받은 뒤 구현을 고친다. ${limit}`
    : `판단 에이전트의 진단이 retry.advice에 있다. 다음 시도(attempt)대로 고치고, 확인 방법(check)으로 먼저 확인한 뒤 b58 report를 실행한다. ${limit}`;
}

// hasDesign은 이 작업에 설계 문서가 있는지다. 없으면 "설계로 돌아가기"를 "다시 시도"와 같게 안내한다.
export function describeRetry(
  work: string,
  retry: RetryState,
  hasDesign: boolean,
): RetryOutput | null {
  if (retry.status === "counting") return null;
  const { status, advice } = retry;
  const redesign = advice?.advice === "redesign" && hasDesign;
  return {
    status,
    stuck: stuckChecks(retry),
    advice:
      advice === null
        ? null
        : {
            advice: advice.advice,
            cause: advice.cause,
            attempt: advice.attempt,
            check: advice.check,
          },
    remaining: remainingFailures(retry),
    next:
      status === "needs-advice"
        ? adviceGuide(work, retry)
        : status === "needs-user"
          ? userGuide(retry)
          : retryGuide(retry, redesign),
  };
}

// 구역의 글을 그대로 돌려준다. 항목이 하나뿐이면 목록 기호를 뗀다. 비었거나 "없음"뿐이면 빈 문자열이다.
function sectionText(lines: string[]): string {
  const written = lines.filter((line) => line.trim() !== "");
  const bare = written.map((line) =>
    line.replace(DECORATION, "").replace(LIST_MARKER, "").trim(),
  );
  if (bare.every((line) => EMPTY_ITEM.test(line))) return "";
  const [only, ...others] = written;
  return only !== undefined && others.length === 0
    ? only.replace(LIST_MARKER, "").trim()
    : lines.join("\n").trim();
}

function readSections(message: string): Map<string, string> {
  const sections = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of message.split("\n")) {
    const title = SECTION_TITLE.exec(line.replace(DECORATION, ""))?.[1];
    if (title === undefined) {
      current?.push(line);
      continue;
    }
    const name = title.replace(/\s+/g, " ");
    current = sections.get(name) ?? [];
    sections.set(name, current);
  }
  return new Map(
    [...sections].map(([name, lines]) => [name, sectionText(lines)]),
  );
}

function adviceOf(word: string): Advice {
  if (word.startsWith("다시")) return "retry";
  return word.startsWith("설계") ? "redesign" : "ask";
}

export function parseAdvice(message: string): ParsedAdvice {
  const lines = message
    .split("\n")
    .map((line) =>
      line.replace(DECORATION, "").replace(LINE_PREFIX, "").trim(),
    );
  const words = lines.flatMap((line) => ADVICE_LINE.exec(line)?.[1] ?? []);
  const works = lines.flatMap((line) => WORK_LINE.exec(line)?.[1] ?? []);
  const sections = readSections(message);
  const cause = sections.get("원인") ?? "";
  const attempt = sections.get("다음 시도") ?? "";
  const check = sections.get("확인 방법") ?? "";
  const [only, ...others] = words;
  const written =
    only !== undefined && others.length === 0 ? adviceOf(only) : "unreadable";
  const complete =
    cause !== "" && (written === "ask" || (attempt !== "" && check !== ""));
  return {
    advice: complete ? written : "unreadable",
    work: works[0] ?? null,
    cause,
    attempt,
    check,
  };
}
