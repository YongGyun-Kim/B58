import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { builtinCheckIds } from "./definitions.ts";
import { EngineError, isRecord, isStringArray } from "./errors.ts";
import {
  afterAdvice,
  afterFailedReport,
  afterResume,
  isAdvice,
  newRetry,
  stuckChecks,
  type Advice,
  type RetryState,
  type StuckCheck,
} from "./retry.ts";
import { isSpecSnapshot, type SpecSnapshot } from "./snapshot.ts";

export const RECORD_DIR = ".b58";
export const WORK_ID = /^[a-z0-9][a-z0-9-]{1,39}$/;

const LOCK_WAIT_MS = 5000;
const LOCK_STALE_MS = 60_000;
const LOCK_RETRY_MS = 50;
const VERDICTS = ["pass", "issues", "incomplete"] as const;
const CRITERION_RESULTS = ["pass", "fail", "unverified"] as const;
const PROMPT_ORIGINS = ["typed", "unmarked"] as const;

export type Verdict = (typeof VERDICTS)[number];

export type CriterionResult = (typeof CRITERION_RESULTS)[number];

export type CriterionVerdict = {
  id: string;
  result: CriterionResult;
  note: string;
};

export type PromptOrigin = (typeof PROMPT_ORIGINS)[number];

export type DocumentRef = { path: string; sha256: string };

export type CheckRecord = {
  id: string;
  passed: boolean;
  exitCode: number | null;
  evidence: string;
  skipped?: true;
  reason?: string;
};

// 작업을 시작할 때 프로젝트의 상태다. 개발 뒤에 새 의존성, 새 실행 파일, 컨벤션 문서의 변경을 이것과 비교한다.
// dependencies는 package.json의 dependencies에 있던 이름이다. package.json을 읽지 못했으면 null이다.
// conventions는 docs/conventions.md의 SHA-256이다. 파일이 없었으면 null이다.
export type ProjectSnapshot = {
  dependencies: string[] | null;
  bin: string[];
  exports: string[];
  productCode: boolean;
  conventions: string | null;
};

export type WorkStarted = {
  seq: number;
  at: string;
  type: "work-started";
  work: string;
  title: string;
  stages: string[];
  engine: string;
  base: string | null;
  dirty: string[] | null;
  project: ProjectSnapshot | null;
};

export type StageReported = {
  seq: number;
  at: string;
  type: "stage-reported";
  stage: string;
  passed: boolean;
  checks: CheckRecord[];
};

export type VerificationRecorded = {
  seq: number;
  at: string;
  type: "verification-recorded";
  stage: string;
  verdict: Verdict;
  agent: string | null;
  evidence: string;
  criteria: CriterionVerdict[];
  missing: string[];
  duplicated: string[];
  outOfScope: string[];
  problems: string[];
};

export type ApprovalRequested = {
  seq: number;
  at: string;
  type: "approval-requested";
  stage: string;
  documents: DocumentRef[];
  snapshot: SpecSnapshot | null;
};

export type StageApproved = {
  seq: number;
  at: string;
  type: "stage-approved";
  stage: string;
  documents: DocumentRef[];
  session: string;
  prompt: string;
  origin: PromptOrigin;
  snapshot: SpecSnapshot | null;
};

// 엔진이 단계를 건너뛰었다. 설계 단계의 조건에 걸리지 않은 작업이다.
export type StageSkipped = {
  seq: number;
  at: string;
  type: "stage-skipped";
  stage: string;
  reason: string;
};

// 엔진이 지난 단계를 다시 열었다. 고친 "바뀌는 곳"이 설계의 조건에 걸리는데 설계 문서가 없는 작업이다.
// stage는 그때의 단계이고 target은 다시 연 단계다.
export type StageReopened = {
  seq: number;
  at: string;
  type: "stage-reopened";
  stage: string;
  target: string;
  reason: string;
  conditions: number[];
};

export type WorkCancelled = {
  seq: number;
  at: string;
  type: "work-cancelled";
  stage: string;
  reason: string;
  session: string;
  prompt: string;
  origin: PromptOrigin;
};

// 판단 에이전트가 끝났다. 거듭 실패한 검사의 원인과 다음에 할 일이다.
export type AdviceRecorded = {
  seq: number;
  at: string;
  type: "advice-recorded";
  stage: string;
  advice: Advice;
  cause: string;
  attempt: string;
  check: string;
  agent: string | null;
  evidence: string;
};

// 판단 대기나 멈춤에서 사용자가 직접 입력한 턴에 b58 report를 실행했다. 실패 수를 처음부터 다시 센다.
export type RetryResumed = {
  seq: number;
  at: string;
  type: "retry-resumed";
  stage: string;
  session: string;
  prompt: string;
  origin: PromptOrigin;
};

export type WorkEvent =
  | WorkStarted
  | StageReported
  | VerificationRecorded
  | ApprovalRequested
  | StageApproved
  | StageSkipped
  | StageReopened
  | AdviceRecorded
  | RetryResumed
  | WorkCancelled;

export type StageStatus =
  "pending" | "active" | "completed" | "skipped" | "cancelled";

export type Verification = Omit<VerificationRecorded, "seq" | "type" | "agent">;

export type StageReport = {
  at: string;
  stage: string;
  passed: boolean;
  checks: CheckRecord[];
  verification: Verification | null;
};

export type WorkState = {
  id: string;
  title: string;
  base: string | null;
  dirty: string[] | null;
  startedAt: string;
  completedAt: string | null;
  current: string | null;
  stages: { id: string; status: StageStatus; completedAt: string | null }[];
  lastReport: StageReport | null;
  // 단계마다 그 단계를 통과한 보고다. 검증 단계 뒤의 단계와 마지막 요약이 검증 단계의 판정과 건너뛴 검사를 여기서 읽는다.
  passedReports: StageReport[];
  verification: Verification | null;
  // 이 작업에 기록된 모든 판정의 문제다. 기록 순서대로 쌓는다. verification은 보고 한 번에 쓰이고 지워지므로 따로 둔다.
  verificationProblems: string[];
  reportsWithoutVerdict: number;
  // 지금 단계에서 거듭 실패한 검사와 판단이다.
  retry: RetryState;
  // 작업이 멈춤 상태가 된 기록이다. 이어서 해도 지우지 않는다.
  holds: { seq: number; at: string; stage: string; checks: StuckCheck[] }[];
  approvalRequest: {
    seq: number;
    at: string;
    stage: string;
    documents: DocumentRef[];
  } | null;
  // 이 작업의 모든 승인 요청이다. 승인 전에 문서를 고쳤을 때 앞의 요청과 비교하는 데 쓴다.
  requests: {
    seq: number;
    documents: DocumentRef[];
    snapshot: SpecSnapshot | null;
  }[];
  approval: {
    at: string;
    stage: string;
    documents: DocumentRef[];
    origin: PromptOrigin;
    snapshot: SpecSnapshot | null;
  } | null;
  // 작업을 시작할 때 프로젝트의 상태다. 이전 엔진이 쓴 기록에는 없어서 null이다.
  project: ProjectSnapshot | null;
  // 엔진이 건너뛴 단계와 이유다.
  skipped: { stage: string; at: string; reason: string }[];
  // 엔진이 다시 연 단계다. from은 그때의 단계다.
  reopened: {
    stage: string;
    from: string;
    at: string;
    reason: string;
    conditions: number[];
  }[];
  // 사용자가 그만두라고 해서 닫은 작업이면 그 기록이다. 끝난 작업과 그만둔 작업은 모두 current가 null이고, 이 칸으로 구별한다.
  cancelled: {
    at: string;
    stage: string;
    reason: string;
    origin: PromptOrigin;
  } | null;
};

function findUp(start: string, name: string): string | null {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, name))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function findRoot(start: string): string | null {
  return findUp(start, RECORD_DIR);
}

export function rootForNewRecord(start: string): string {
  return findRoot(start) ?? findUp(start, ".git") ?? start;
}

function workDir(root: string, work: string): string {
  return join(root, RECORD_DIR, "work", work);
}

function eventsFile(root: string, work: string): string {
  return join(workDir(root, work), "events.jsonl");
}

export function workExists(root: string, work: string): boolean {
  return existsSync(eventsFile(root, work));
}

export function listWorks(root: string): string[] {
  const dir = join(root, RECORD_DIR, "work");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => workExists(root, name))
    .sort();
}

function corrupt(file: string, problem: string): EngineError {
  return new EngineError(
    "record-corrupt",
    `${file}: ${problem}`,
    "기록 파일을 git에서 되돌린다. 기록 파일은 엔진만 쓴다.",
  );
}

function isCheckRecord(value: unknown): value is CheckRecord {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.passed === "boolean" &&
    (typeof value.exitCode === "number" || value.exitCode === null) &&
    typeof value.evidence === "string" &&
    (value.skipped === undefined || value.skipped === true) &&
    (value.reason === undefined || typeof value.reason === "string")
  );
}

function isVerdict(value: unknown): value is Verdict {
  return VERDICTS.some((verdict) => verdict === value);
}

function isCriterionVerdict(value: unknown): value is CriterionVerdict {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    CRITERION_RESULTS.some((result) => result === value.result) &&
    typeof value.note === "string"
  );
}

// 이전 버전의 엔진이 쓴 사건에는 없는 칸이다. 없으면 빈 목록으로 읽는다.
function optionalList<T>(
  value: unknown,
  guard: (item: unknown) => item is T,
): T[] | null {
  if (value === undefined) return [];
  return Array.isArray(value) && value.every(guard) ? value : null;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isPromptOrigin(value: unknown): value is PromptOrigin {
  return PROMPT_ORIGINS.some((origin) => origin === value);
}

function isDocumentRef(value: unknown): value is DocumentRef {
  return (
    isRecord(value) &&
    typeof value.path === "string" &&
    typeof value.sha256 === "string"
  );
}

function isProjectSnapshot(value: unknown): value is ProjectSnapshot {
  return (
    isRecord(value) &&
    (isStringArray(value.dependencies) || value.dependencies === null) &&
    isStringArray(value.bin) &&
    isStringArray(value.exports) &&
    typeof value.productCode === "boolean" &&
    (typeof value.conventions === "string" || value.conventions === null)
  );
}

function isConditionList(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.every((item) => Number.isInteger(item) && item >= 1 && item <= 4)
  );
}

function isDocumentList(value: unknown): value is DocumentRef[] {
  return Array.isArray(value) && value.length > 0 && value.every(isDocumentRef);
}

function parseEvent(file: string, index: number, line: string): WorkEvent {
  const where = `${index + 1}번째 줄`;
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    throw corrupt(file, `${where}을 JSON으로 읽을 수 없다.`);
  }
  if (!isRecord(data)) throw corrupt(file, `${where}이 객체가 아니다.`);
  const { seq, at } = data;
  if (seq !== index + 1 || typeof at !== "string") {
    throw corrupt(file, `${where}의 순번이나 시각이 맞지 않는다.`);
  }
  if (data.type === "work-started") {
    const { work, title, stages, engine } = data;
    // 이전 버전의 엔진이 쓴 사건에는 base와 dirty가 없다. base는 null로, dirty는 빈 목록으로 읽는다.
    const base = data.base ?? null;
    const dirty = data.dirty === undefined ? [] : data.dirty;
    // 설계 단계가 없던 엔진이 쓴 사건에는 project가 없다. null로 읽는다.
    const project = data.project ?? null;
    if (
      typeof work === "string" &&
      typeof title === "string" &&
      isStringArray(stages) &&
      stages.length > 0 &&
      typeof engine === "string" &&
      (typeof base === "string" || base === null) &&
      (isStringArray(dirty) || dirty === null) &&
      (project === null || isProjectSnapshot(project))
    ) {
      const type = "work-started";
      return {
        seq,
        at,
        type,
        work,
        title,
        stages,
        engine,
        base,
        dirty,
        project,
      };
    }
  }
  if (data.type === "stage-reported") {
    const { stage, passed, checks } = data;
    if (
      typeof stage === "string" &&
      typeof passed === "boolean" &&
      Array.isArray(checks) &&
      checks.every(isCheckRecord)
    ) {
      return { seq, at, type: "stage-reported", stage, passed, checks };
    }
  }
  if (data.type === "verification-recorded") {
    const { stage, verdict, agent, evidence } = data;
    const criteria = optionalList(data.criteria, isCriterionVerdict);
    const missing = optionalList(data.missing, isString);
    const duplicated = optionalList(data.duplicated, isString);
    const outOfScope = optionalList(data.outOfScope, isString);
    // 0.9.7까지의 엔진은 문제를 기록하지 않았다. 없으면 빈 목록으로 읽는다.
    const problems = optionalList(data.problems, isString);
    if (
      typeof stage === "string" &&
      isVerdict(verdict) &&
      (typeof agent === "string" || agent === null) &&
      typeof evidence === "string" &&
      criteria !== null &&
      missing !== null &&
      duplicated !== null &&
      outOfScope !== null &&
      problems !== null
    ) {
      return {
        seq,
        at,
        type: "verification-recorded",
        stage,
        verdict,
        agent,
        evidence,
        criteria,
        missing,
        duplicated,
        outOfScope,
        problems,
      };
    }
  }
  if (data.type === "approval-requested") {
    const { stage, documents } = data;
    // 이전 버전의 엔진은 문서의 요약을 쓰지 않았다. 요약이 없으면 null로 읽는다.
    const snapshot = data.snapshot ?? null;
    if (
      typeof stage === "string" &&
      isDocumentList(documents) &&
      (snapshot === null || isSpecSnapshot(snapshot))
    ) {
      const type = "approval-requested";
      return { seq, at, type, stage, documents, snapshot };
    }
  }
  if (data.type === "stage-approved") {
    const { stage, documents, session, prompt, origin } = data;
    // 이전 버전의 엔진은 문서의 요약을 쓰지 않았다. 요약이 없으면 null로 읽는다.
    const snapshot = data.snapshot ?? null;
    if (
      typeof stage === "string" &&
      isDocumentList(documents) &&
      typeof session === "string" &&
      typeof prompt === "string" &&
      isPromptOrigin(origin) &&
      (snapshot === null || isSpecSnapshot(snapshot))
    ) {
      const type = "stage-approved";
      return {
        seq,
        at,
        type,
        stage,
        documents,
        session,
        prompt,
        origin,
        snapshot,
      };
    }
  }
  if (data.type === "stage-skipped") {
    const { stage, reason } = data;
    if (typeof stage === "string" && typeof reason === "string") {
      return { seq, at, type: "stage-skipped", stage, reason };
    }
  }
  if (data.type === "stage-reopened") {
    const { stage, target, reason, conditions } = data;
    if (
      typeof stage === "string" &&
      typeof target === "string" &&
      typeof reason === "string" &&
      isConditionList(conditions)
    ) {
      const type = "stage-reopened";
      return { seq, at, type, stage, target, reason, conditions };
    }
  }
  if (data.type === "advice-recorded") {
    const { stage, advice, cause, attempt, check, agent, evidence } = data;
    if (
      typeof stage === "string" &&
      isAdvice(advice) &&
      typeof cause === "string" &&
      typeof attempt === "string" &&
      typeof check === "string" &&
      (typeof agent === "string" || agent === null) &&
      typeof evidence === "string"
    ) {
      return {
        seq,
        at,
        type: "advice-recorded",
        stage,
        advice,
        cause,
        attempt,
        check,
        agent,
        evidence,
      };
    }
  }
  if (data.type === "retry-resumed") {
    const { stage, session, prompt, origin } = data;
    if (
      typeof stage === "string" &&
      typeof session === "string" &&
      typeof prompt === "string" &&
      isPromptOrigin(origin)
    ) {
      return { seq, at, type: "retry-resumed", stage, session, prompt, origin };
    }
  }
  if (data.type === "work-cancelled") {
    const { stage, reason, session, prompt, origin } = data;
    if (
      typeof stage === "string" &&
      typeof reason === "string" &&
      reason.trim() !== "" &&
      typeof session === "string" &&
      typeof prompt === "string" &&
      isPromptOrigin(origin)
    ) {
      const type = "work-cancelled";
      return { seq, at, type, stage, reason, session, prompt, origin };
    }
  }
  throw corrupt(file, `${where}의 형식이 맞지 않는다.`);
}

// 새 상태가 멈춤이면 멈춘 기록도 남긴다.
function moveRetry(state: WorkState, stage: string, next: RetryState): void {
  const stopped =
    next.status === "needs-user" && state.retry.status !== "needs-user";
  state.retry = next;
  if (stopped && next.since !== null) {
    state.holds.push({ ...next.since, stage, checks: stuckChecks(next) });
  }
}

function reduce(file: string, events: WorkEvent[]): WorkState {
  const first = events[0];
  if (first === undefined || first.type !== "work-started") {
    throw corrupt(file, "첫 사건이 작업 시작이 아니다.");
  }
  const state: WorkState = {
    id: first.work,
    title: first.title,
    base: first.base,
    dirty: first.dirty,
    startedAt: first.at,
    completedAt: null,
    current: first.stages[0] ?? null,
    stages: first.stages.map((id, index) => ({
      id,
      status: index === 0 ? "active" : "pending",
      completedAt: null,
    })),
    lastReport: null,
    passedReports: [],
    verification: null,
    verificationProblems: [],
    reportsWithoutVerdict: 0,
    retry: newRetry(),
    holds: [],
    approvalRequest: null,
    requests: [],
    approval: null,
    project: first.project,
    skipped: [],
    reopened: [],
    cancelled: null,
  };
  const verificationChecks = builtinCheckIds("verification");
  for (const event of events.slice(1)) {
    // 끝난 작업과 그만둔 작업은 current가 null이라서 그 뒤의 사건은 여기서 걸린다.
    if (event.type === "work-started" || event.stage !== state.current) {
      throw corrupt(file, `${event.seq}번째 사건이 현재 단계와 맞지 않는다.`);
    }
    if (event.type === "work-cancelled") {
      const { at, stage, reason, origin } = event;
      state.cancelled = { at, stage, reason, origin };
      const stopped = state.stages.find((item) => item.id === stage);
      if (stopped !== undefined) stopped.status = "cancelled";
      state.current = null;
      continue;
    }
    if (event.type === "stage-skipped") {
      const { at, stage, reason } = event;
      state.skipped.push({ stage, at, reason });
      advance(file, state, stage, at, "skipped");
      continue;
    }
    if (event.type === "stage-reopened") {
      const { at, stage, target, reason, conditions } = event;
      const from = state.stages.findIndex((item) => item.id === stage);
      const to = state.stages.findIndex((item) => item.id === target);
      if (to === -1 || to >= from) {
        throw corrupt(
          file,
          `${event.seq}번째 사건이 다시 열 수 없는 단계를 가리킨다.`,
        );
      }
      state.stages.forEach((item, index) => {
        if (index < to || index > from) return;
        item.status = index === to ? "active" : "pending";
        item.completedAt = null;
      });
      state.current = target;
      state.retry = newRetry();
      state.reopened.push({
        stage: target,
        from: stage,
        at,
        reason,
        conditions,
      });
      continue;
    }
    if (event.type === "verification-recorded") {
      const { seq, type, agent, ...verification } = event;
      state.verification = verification;
      state.verificationProblems.push(...verification.problems);
      continue;
    }
    if (event.type === "advice-recorded") {
      moveRetry(state, event.stage, afterAdvice(state.retry, event));
      continue;
    }
    if (event.type === "retry-resumed") {
      moveRetry(state, event.stage, afterResume(state.retry));
      continue;
    }
    if (event.type === "approval-requested") {
      const { seq, at, stage, documents, snapshot } = event;
      state.approvalRequest = { seq, at, stage, documents };
      state.requests.push({ seq, documents, snapshot });
      continue;
    }
    if (event.type === "stage-approved") {
      const { at, stage, documents, origin, snapshot } = event;
      state.approval = { at, stage, documents, origin, snapshot };
      // 승인받은 문서가 바뀌었으니 판정도 새로 받는다. 판정 없이 실패한 보고와 거듭 실패한 검사를 다시 센다.
      state.reportsWithoutVerdict = 0;
      state.retry = newRetry();
      continue;
    }
    const { at, stage, passed, checks } = event;
    const verification = state.verification;
    const verdict = verification?.verdict ?? "incomplete";
    const report = { at, stage, passed, checks, verification };
    state.lastReport = report;
    state.verification = null;
    if (!passed) {
      // 판정 검사를 실행한 보고만 센다. 승인을 기다리느라 판정 검사를 건너뛴 보고와,
      // 판정 검사가 없는 단계의 보고는 검증 에이전트가 판정할 기회가 아니었다.
      const judged = checks.some(
        (check) => verificationChecks.has(check.id) && check.skipped !== true,
      );
      if (judged) {
        state.reportsWithoutVerdict =
          verdict === "incomplete" ? state.reportsWithoutVerdict + 1 : 0;
      }
      moveRetry(state, stage, afterFailedReport(state.retry, event, verdict));
      continue;
    }
    state.reportsWithoutVerdict = 0;
    state.passedReports.push(report);
    // 승인은 다음 단계로 이어진다. 개발 단계와 검증 단계도 승인받은 문서인지 확인한다.
    state.approvalRequest = null;
    advance(file, state, stage, at, "completed");
  }
  return state;
}

// stage를 끝내고 다음 단계로 넘어간다. 다음 단계가 없으면 작업이 끝난다.
function advance(
  file: string,
  state: WorkState,
  stage: string,
  at: string,
  status: "completed" | "skipped",
): void {
  const index = state.stages.findIndex((item) => item.id === stage);
  const done = state.stages[index];
  if (done === undefined)
    throw corrupt(file, `단계 목록에 없는 단계다: ${stage}`);
  done.status = status;
  done.completedAt = at;
  state.retry = newRetry();
  const following = state.stages[index + 1];
  if (following === undefined) {
    state.current = null;
    state.completedAt = at;
  } else {
    following.status = "active";
    state.current = following.id;
  }
}

// 작업의 사건과 그 사건에서 계산한 상태다. 기록을 읽기만 한다.
export function readWorkEvents(
  root: string,
  work: string,
): { state: WorkState; events: WorkEvent[] } {
  const file = eventsFile(root, work);
  if (!existsSync(file)) {
    throw new EngineError(
      "work-not-found",
      `없는 작업이다: ${work}`,
      "b58 status로 작업 목록을 확인한다.",
    );
  }
  const events = readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line, index) => parseEvent(file, index, line));
  const state = reduce(file, events);
  if (state.id !== work) throw corrupt(file, "작업 ID가 폴더 이름과 다르다.");
  return { state, events };
}

export function readWork(
  root: string,
  work: string,
): { state: WorkState; nextSeq: number } {
  const { state, events } = readWorkEvents(root, work);
  return { state, nextSeq: events.length + 1 };
}

export function listOpenWorks(
  root: string,
): { state: WorkState; nextSeq: number }[] {
  return listWorks(root)
    .map((id) => readWork(root, id))
    .filter((item) => item.state.current !== null);
}

export function appendEvent(
  root: string,
  work: string,
  event: WorkEvent,
): void {
  mkdirSync(workDir(root, work), { recursive: true });
  appendFileSync(eventsFile(root, work), `${JSON.stringify(event)}\n`);
}

export function writeEvidence(
  root: string,
  work: string,
  name: string,
  content: unknown,
): string {
  const relative = join(RECORD_DIR, "work", work, "evidence", name);
  const file = join(root, relative);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(content, null, 2)}\n`);
  return relative;
}

function lockAge(lock: string): number {
  try {
    return Date.now() - statSync(lock).mtimeMs;
  } catch {
    return 0;
  }
}

export function withWorkLock<T>(
  root: string,
  work: string,
  action: () => T,
): T {
  const lock = join(workDir(root, work), "lock");
  const deadline = Date.now() + LOCK_WAIT_MS;
  mkdirSync(workDir(root, work), { recursive: true });
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      const taken =
        error instanceof Error && "code" in error && error.code === "EEXIST";
      if (!taken) throw error;
    }
    if (lockAge(lock) > LOCK_STALE_MS) {
      rmSync(lock, { recursive: true, force: true });
    } else if (Date.now() > deadline) {
      throw new EngineError(
        "record-busy",
        `다른 b58 명령이 작업 ${work}의 기록을 쓰고 있다.`,
        "잠시 뒤에 같은 명령을 다시 실행한다.",
      );
    } else {
      Bun.sleepSync(LOCK_RETRY_MS);
    }
  }
  try {
    return action();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}
