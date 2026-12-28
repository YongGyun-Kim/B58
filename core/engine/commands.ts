import { existsSync } from "node:fs";
import { join } from "node:path";
import { describeAppCli } from "./app-cli.ts";
import {
  askCommentRule,
  checkComments,
  commentInstruction,
  needsCommentRule,
  readCommentRule,
  REQUIREMENTS_STAGE,
  summarizeComments,
  type CommentQuestion,
} from "./comments.ts";
import {
  approvalStatus,
  checkApproval,
  checkCriteriaTests,
  checkSpecFormat,
  checkVerification,
  planCommand,
  readCommandOverrides,
  runPlannedCheck,
  skipReason,
  summarizeOutput,
  type CheckRun,
} from "./checks.ts";
import {
  loadChecks,
  loadStages,
  type BuiltinCheck,
  type CheckDefinition,
  type StageDefinition,
} from "./definitions.ts";
import { checkConventions, describeConventions } from "./conventions.ts";
import {
  approvalDocuments,
  checkDeclaredChanges,
  checkDeclaredEntrances,
  checkDesign,
  conventionsStatus,
  describeDesign,
  DESIGN_STAGE,
  isDesignWork,
  planReopen,
  planSkip,
  projectSnapshot,
  readDeviations,
  workDocuments,
} from "./design.ts";
import { EngineError } from "./errors.ts";
import {
  checkFeatureMap,
  describeEarlierMaps,
  describeFeatures,
  describeMapChanges,
  listEntrances,
} from "./features.ts";
import { changesSince, headCommit, workBase, workChanges } from "./git.ts";
import { CANCEL_REQUEST, takeGrant } from "./local.ts";
import { progressOf, statusText } from "./progress.ts";
import {
  describeRetry,
  stuckReports,
  type ParsedAdvice,
  type RetryOutput,
} from "./retry.ts";
import {
  appendEvent,
  listOpenWorks,
  listWorks,
  readWork,
  rootForNewRecord,
  withWorkLock,
  WORK_ID,
  workExists,
  writeEvidence,
  type CheckRecord,
  type DocumentRef,
  type Verification,
  type VerificationRecorded,
  type WorkState,
} from "./record.ts";
import {
  AUTOMATED_TEST,
  documentPaths,
  EXECUTION_CHECK,
  hashDocuments,
  sameDocuments,
  summarizeSpec,
  USER_CHECK,
  WEAK_BASIS,
  type Criterion,
  type SpecSummary,
} from "./spec.ts";
import {
  compareSnapshots,
  snapshotSpec,
  type SpecChanges,
  type SpecSnapshot,
} from "./snapshot.ts";
import { VERSION } from "./version.ts";

type StageChecks = { stage: StageDefinition; checks: CheckDefinition[] };

// approved는 사용자가 승인한 문서, requested는 앞에서 승인을 요청한 문서와 비교했다는 뜻이다.
type ChangeBase = "approved" | "requested";

// 용어, 스토리, 블록은 바뀐 것을 계산할 때만 쓴다. review에는 넣지 않는다.
// declared는 design에 계산한 결과와 함께 넣는다.
type Review = Omit<
  SpecSummary,
  "criteria" | "terms" | "stories" | "blocks" | "declared"
> & {
  userChecks: { id: string; then: string[] }[];
  documents: string[];
  changes: (SpecChanges & { base: ChangeBase; documents: string[] }) | null;
  changesReason: string | null;
  design: ReturnType<typeof describeReviewDesign>;
  conventions: { path: string; status: string } | null;
  comments: CommentQuestion | null;
};

type SpecFacts = {
  criteria: Criterion[];
  automated: boolean;
  needed: boolean;
};

export type VerdictDetails = Pick<
  VerificationRecorded,
  "verdict" | "criteria" | "missing" | "duplicated" | "outOfScope" | "problems"
>;

function resolveWork(
  root: string,
  work: string | undefined,
): { state: WorkState; nextSeq: number } {
  if (work !== undefined) return readWork(root, work);
  const open = listOpenWorks(root);
  const [only, ...others] = open;
  if (only === undefined) {
    throw new EngineError(
      "no-open-work",
      "열린 작업이 없다.",
      "b58 start <작업 ID> --title <제목>으로 작업을 시작한다.",
    );
  }
  if (others.length > 0) {
    const ids = open.map((item) => item.state.id).join(", ");
    throw new EngineError(
      "work-ambiguous",
      `열린 작업이 여러 개다: ${ids}`,
      "--work <작업 ID>로 작업을 지정한다.",
    );
  }
  return only;
}

function refuseCancelled(state: WorkState): void {
  if (state.cancelled === null) return;
  throw new EngineError(
    "work-cancelled",
    `이미 그만둔 작업이다: ${state.id}. 이유: ${state.cancelled.reason}`,
    "그만둔 작업은 이어서 하지 않는다. b58 status로 상태를 확인한다.",
  );
}

// 그만둔 작업과 끝난 작업이면 오류를 낸다. 열린 작업이면 현재 단계를 돌려준다.
function openStage(state: WorkState): string {
  refuseCancelled(state);
  if (state.current === null) {
    throw new EngineError(
      "work-completed",
      `이미 끝난 작업이다: ${state.id}`,
      "b58 status로 상태를 확인한다.",
    );
  }
  return state.current;
}

// 설계 단계와 함께 더한 검사다. 설계 단계가 없던 엔진으로 시작한 작업은 이 검사 없이 이전 순서대로 끝난다.
const DESIGN_CHECKS: BuiltinCheck[] = [
  "conventions",
  "design-format",
  "declared-changes",
];

function resolveStage(
  root: string,
  stageId: string,
  state: WorkState,
): StageChecks {
  const definitions = loadChecks();
  const stage = loadStages(definitions).find((item) => item.id === stageId);
  if (stage === undefined) {
    throw new EngineError(
      "stage-missing",
      `단계 ${stageId}의 정의가 이 엔진 버전에 없다.`,
      "작업을 시작한 엔진 버전을 b58 status로 확인하고 그 버전으로 실행한다.",
    );
  }
  const overrides = readCommandOverrides(root, definitions);
  const designWork = isDesignWork(state);
  const checks = stage.checks.flatMap((id): CheckDefinition[] => {
    const definition = definitions.get(id);
    if (definition === undefined) return [];
    if ("builtin" in definition) {
      return designWork || !DESIGN_CHECKS.includes(definition.builtin)
        ? [definition]
        : [];
    }
    return [
      { ...definition, command: overrides.get(id) ?? definition.command },
    ];
  });
  return { stage, checks };
}

function isBuiltin(check: CheckDefinition, builtin: BuiltinCheck): boolean {
  return "builtin" in check && check.builtin === builtin;
}

function uses(checks: CheckDefinition[], builtin: BuiltinCheck): boolean {
  return checks.some((check) => isBuiltin(check, builtin));
}

function idsWith(criteria: Criterion[], method: string): string[] {
  return criteria
    .filter((criterion) => criterion.method === method)
    .map((criterion) => criterion.id);
}

// 문서를 읽지 못하면 실행 확인 기준이 있다고 본다. 이때는 형식 검사가 실패한다.
function specFacts(root: string, work: string): SpecFacts {
  const spec = summarizeSpec(root, work);
  const criteria = spec?.criteria ?? [];
  return {
    criteria,
    automated: idsWith(criteria, AUTOMATED_TEST).length > 0,
    needed: spec === null || idsWith(criteria, EXECUTION_CHECK).length > 0,
  };
}

// 검증 검사를 통과한 보고에 쓰인 판정이다. 검증 단계 뒤의 단계에서도 읽는다.
function passedVerification(state: WorkState): Verification | null {
  const report = [...state.passedReports]
    .reverse()
    .find((item) => item.verification !== null);
  return report?.verification ?? null;
}

// 이 작업에서 검증 에이전트가 실행해서 통과로 판정한 기준의 ID다.
function verifiedCriteria(state: WorkState): string[] {
  return (passedVerification(state)?.criteria ?? [])
    .filter((criterion) => criterion.result === "pass")
    .map((criterion) => criterion.id);
}

// 검사마다 그 검사를 실행한 단계 가운데 마지막으로 통과한 보고의 기록이다. 순서는 검사가 처음 나온 순서다.
function lastPassedChecks(state: WorkState): CheckRecord[] {
  const latest = new Map<string, CheckRecord>();
  for (const report of state.passedReports) {
    for (const check of report.checks) latest.set(check.id, check);
  }
  return [...latest.values()];
}

// 마지막 요약에 넣는 설계 단계의 결과다. 설계 단계가 없던 작업은 null이다.
function describeDesignResult(state: WorkState) {
  if (!isDesignWork(state)) return null;
  const stage = state.stages.find((item) => item.id === DESIGN_STAGE);
  return {
    status: stage?.status ?? null,
    skipped:
      state.skipped.find((item) => item.stage === DESIGN_STAGE)?.reason ?? null,
    reopened: state.reopened
      .filter((item) => item.stage === DESIGN_STAGE)
      .map(({ from, reason }) => ({ from, reason })),
  };
}

function describeCompletion(root: string, state: WorkState) {
  const spec = summarizeSpec(root, state.id);
  const criteria = spec?.criteria ?? [];
  const verification = passedVerification(state);
  const verdicts = verification?.criteria ?? [];
  const notes = (result: string) =>
    verdicts
      .filter((item) => item.result === result)
      .map(({ id, note }) => ({ id, note }));
  const changes = changedFilesOf(root, state);
  return {
    purpose: spec?.purpose ?? null,
    tested: idsWith(criteria, AUTOMATED_TEST),
    verified: notes("pass"),
    unverified: notes("unverified"),
    userChecks: criteria
      .filter((criterion) => criterion.method === USER_CHECK)
      .map(({ id, then }) => ({ id, then })),
    skippedChecks: lastPassedChecks(state).flatMap((check) =>
      check.skipped === true
        ? [{ id: check.id, reason: check.reason ?? "" }]
        : [],
    ),
    outOfScope: verification?.outOfScope ?? [],
    weakDecisions: (spec?.decisions ?? [])
      .filter((decision) => decision.basis === WEAK_BASIS)
      .map(({ id, text }) => ({ id, text })),
    design: describeDesignResult(state),
    comments: summarizeComments(
      root,
      changes.changedFiles,
      workBase(root, state).point,
    ),
    ...changes,
    ...describeMapChanges(
      root,
      workBase(root, state).point,
      changes.changedFiles,
    ),
  };
}

// 이 작업의 요구사항 문서와 스토리 문서는 documents에 따로 나온다. 바뀐 파일의 목록에서 뺀다.
function changedFilesOf(root: string, state: WorkState) {
  const { point, merged } = workBase(root, state);
  return {
    ...workChanges(
      root,
      point,
      state.dirty ?? [],
      Object.values(documentPaths(state.id)),
    ),
    mergedSinceStart: merged,
  };
}

// 사용자가 승인한 문서가 있으면 그 문서와 비교한다. 없으면 지금 문서와 내용이 다른 승인 요청 가운데 가장 최근 것과 비교한다.
// 같은 문서의 요청은 비교 기준이 아니다. 문서를 고치지 않고 다시 보고해도 "바뀐 것 없음"이 나오지 않는다.
function comparisonBase(
  state: WorkState,
  documents: DocumentRef[],
): {
  base: ChangeBase;
  documents: DocumentRef[];
  snapshot: SpecSnapshot | null;
} | null {
  if (state.approval !== null) {
    const { documents: approved, snapshot } = state.approval;
    return { base: "approved", documents: approved, snapshot };
  }
  const earlier = [...state.requests]
    .reverse()
    .find((request) => !sameDocuments(request.documents, documents));
  if (earlier === undefined) return null;
  return {
    base: "requested",
    documents: earlier.documents,
    snapshot: earlier.snapshot,
  };
}

// 비교할 요약이 없으면 changes는 null이고 changesReason에 이유를 쓴다.
function describeChanges(
  state: WorkState,
  summary: SpecSummary,
  documents: DocumentRef[],
): Pick<Review, "changes" | "changesReason"> {
  const compared = comparisonBase(state, documents);
  if (compared === null) {
    return {
      changes: null,
      changesReason:
        "사용자가 승인한 문서와 앞에서 승인을 요청한 다른 문서가 없다. 처음 승인을 요청하는 문서다.",
    };
  }
  if (compared.snapshot === null) {
    return {
      changes: null,
      changesReason:
        compared.base === "approved"
          ? "이전 승인의 기록에 문서의 요약이 없다. 요약을 저장하기 전의 엔진이 쓴 기록이다."
          : "앞의 승인 요청 기록에 문서의 요약이 없다. 요약을 저장하기 전의 엔진이 쓴 기록이다.",
    };
  }
  const before = compared.documents;
  const paths = new Set([
    ...before.map((document) => document.path),
    ...documents.map((document) => document.path),
  ]);
  const differing = [...paths].filter(
    (path) =>
      before.find((document) => document.path === path)?.sha256 !==
      documents.find((document) => document.path === path)?.sha256,
  );
  const changes = compareSnapshots(compared.snapshot, snapshotSpec(summary));
  // 요약은 요구사항 문서와 스토리 문서만 담는다. 설계 문서, 계약 문서, 컨벤션 문서가 바뀌면 목록에 없는 변경이다.
  const { requirements, stories } = documentPaths(state.id);
  const outside = differing.some(
    (path) => path !== requirements && path !== stories,
  );
  return {
    changes: {
      base: compared.base,
      ...changes,
      unlisted: (changes.unlisted && differing.length > 0) || outside,
      documents: differing,
    },
    changesReason: null,
  };
}

// 승인 요청에 넣는 설계 단계의 판정이다. 사용자가 승인할 때 이 작업이 설계를 거치는지 안다.
function describeReviewDesign(root: string, state: WorkState) {
  const design = describeDesign(root, state);
  if (design === null) return null;
  const { required, conditions, contract, reason, declared, documents } =
    design;
  return {
    required,
    conditions,
    contract,
    reason,
    declared,
    documents,
    deviations: readDeviations(root, state.id),
  };
}

function describeReview(root: string, state: WorkState): Review | null {
  const summary = summarizeSpec(root, state.id);
  if (summary === null) return null;
  const documents = approvalDocuments(root, state);
  const { criteria, terms, stories, blocks, declared, ...rest } = summary;
  return {
    ...rest,
    userChecks: criteria
      .filter((criterion) => criterion.method === USER_CHECK)
      .map(({ id, then }) => ({ id, then })),
    documents: documents.map((document) => document.path),
    ...describeChanges(state, summary, documents),
    design: describeReviewDesign(root, state),
    conventions: isDesignWork(state)
      ? {
          path: describeConventions(root, state, false).path,
          status: conventionsStatus(root, state),
        }
      : null,
    comments:
      state.current === REQUIREMENTS_STAGE ? askCommentRule(root, state) : null,
  };
}

function describeApproval(state: WorkState, documents: DocumentRef[]) {
  const status = approvalStatus(state, documents);
  const steps = {
    none: "문서를 쓴 뒤 b58 report를 실행한다. 형식 검사가 통과하면 엔진이 승인 요청을 기록한다.",
    changed:
      "승인을 요청하거나 받은 뒤에 문서가 바뀌었다. b58 report를 다시 실행한다.",
    waiting:
      "사용자의 승인을 기다리고 있다. 문서를 사용자에게 보여 주고 승인을 요청한 뒤 멈춘다. 사용자가 승인하면 그 턴에서 b58 approve를 실행한다.",
    approved:
      "사용자가 지금의 문서를 승인했다. 이 단계의 일을 마치면 b58 report를 실행한다.",
  };
  return {
    status,
    requestedAt: state.approvalRequest?.at ?? null,
    approvedAt: state.approval?.at ?? null,
    next: steps[status],
  };
}

function hasDesign(root: string, state: WorkState): boolean {
  return existsSync(join(root, documentPaths(state.id).design));
}

function retryOf(root: string, state: WorkState): RetryOutput | null {
  return describeRetry(state.id, state.retry, hasDesign(root, state));
}

// 주석 규칙은 요구사항 단계에서 묻고, 주석을 검사하는 단계에서 지시한다. 다른 단계에는 넣지 않는다.
function describeComments(
  root: string,
  state: WorkState,
  checks: CheckDefinition[],
) {
  const asking = state.current === REQUIREMENTS_STAGE;
  const checking = uses(checks, "comments");
  if (!asking && !checking) return {};
  const choice = readCommentRule(root);
  return {
    comments: {
      choice,
      question: asking ? askCommentRule(root, state) : null,
      rule: checking ? commentInstruction(choice) : null,
    },
  };
}

export function next(root: string, work: string | undefined) {
  const { state } = resolveWork(root, work);
  refuseCancelled(state);
  const target = { id: state.id, title: state.title };
  const progress = progressOf(state);
  if (state.current === null) {
    return {
      work: target,
      progress,
      done: true,
      completedAt: state.completedAt,
      summary: describeCompletion(root, state),
    };
  }
  const { stage, checks } = resolveStage(root, state.current, state);
  const facts = specFacts(root, state.id);
  const last = state.lastReport;
  const written = approvalDocuments(root, state);
  const design = describeDesign(root, state);
  const retry = retryOf(root, state);
  const beforeDesign =
    design !== null &&
    state.stages.findIndex((item) => item.id === stage.id) <
      state.stages.findIndex((item) => item.id === DESIGN_STAGE);
  return {
    work: target,
    progress,
    done: false,
    stage: { id: stage.id, title: stage.title },
    retry,
    instruction: stage.instruction,
    checks: checks.map((check) =>
      "builtin" in check ? check : planCommand(root, check, facts.automated),
    ),
    ...(uses(checks, "spec-format") || written.length > 0
      ? { documents: workDocuments(state) }
      : {}),
    // 요구사항 단계에서는 "바뀌는 곳"을 쓸 때 볼 기능 지도의 이름과 입구 파일도 준다.
    ...(design !== null
      ? {
          design: beforeDesign
            ? {
                ...design,
                maps: listEntrances(root).map(({ name, entries }) => ({
                  name,
                  entries,
                })),
              }
            : design,
        }
      : {}),
    ...(uses(checks, "conventions") && isDesignWork(state)
      ? { conventions: describeConventions(root, state, true) }
      : {}),
    ...describeComments(root, state, checks),
    ...(uses(checks, "approval")
      ? { approval: describeApproval(state, written) }
      : {}),
    ...(uses(checks, "verification")
      ? {
          verification: {
            needed: facts.needed,
            recorded: state.verification,
            appCli: describeAppCli(root),
          },
        }
      : {}),
    ...(uses(checks, "feature-map")
      ? {
          features: describeFeatures(
            root,
            changedFilesOf(root, state).changedFiles,
            verifiedCriteria(state),
          ),
        }
      : {}),
    lastAttempt: last !== null && last.stage === stage.id ? last : null,
    after:
      retry?.next ??
      "일을 마치면 b58 report를 실행한다. 엔진이 검사를 실행하고 이 단계의 완료를 판정한다.",
  };
}

export function start(
  base: string,
  work: string | undefined,
  title: string | undefined,
) {
  const usage = "b58 start <작업 ID> --title <제목> 형식으로 실행한다.";
  if (work === undefined || !WORK_ID.test(work)) {
    throw new EngineError(
      "usage",
      "작업 ID는 영문 소문자, 숫자, 하이픈으로 2자에서 40자까지 쓴다.",
      usage,
    );
  }
  if (title === undefined || title.trim() === "") {
    throw new EngineError("usage", "작업 제목이 없다.", usage);
  }
  const root = rootForNewRecord(base);
  if (workExists(root, work)) {
    throw new EngineError(
      "work-exists",
      `같은 ID의 작업이 이미 있다: ${work}`,
      "다른 작업 ID를 쓰거나 b58 next --work 로 그 작업을 이어서 한다.",
    );
  }
  const stages = loadStages(loadChecks()).map((stage) => stage.id);
  // 시작할 때 이미 바뀌어 있던 파일은 이 작업의 변경이 아니다. 기록을 만들기 전에 계산한다.
  const head = headCommit(root);
  const dirty = head === null ? null : changesSince(root, head);
  // 개발 뒤에 새 의존성, 새 실행 파일, 컨벤션 문서의 변경을 이 상태와 비교한다.
  const project = projectSnapshot(root);
  appendEvent(root, work, {
    seq: 1,
    at: new Date().toISOString(),
    type: "work-started",
    work,
    title: title.trim(),
    stages,
    engine: VERSION,
    base: head,
    dirty,
    project,
  });
  return next(root, work);
}

// 이 작업에서 바뀐 파일이다. 시작 전부터 바뀌어 있던 파일도 이 작업이 더 바꿨는지 알 수 없으므로 넣는다.
// git이 없거나 이전 기록이라 시작 커밋을 모르면 null이다.
function workFiles(root: string, state: WorkState): string[] | null {
  const { point } = workBase(root, state);
  return point === null ? null : changesSince(root, point);
}

// 승인을 받기 전에도 실행하는 문서 검사다.
const DOCUMENT_CHECKS: BuiltinCheck[] = [
  "spec-format",
  "design-format",
  "conventions",
];

function isDocumentCheck(check: CheckDefinition): boolean {
  return DOCUMENT_CHECKS.some((builtin) => isBuiltin(check, builtin));
}

// 문서가 승인받은 것과 다르면 문서 검사만 실행하고 승인을 요청한다. 다른 검사는 승인을 받은 뒤에 실행한다.
function runChecks(
  root: string,
  state: WorkState,
  stageId: string,
  checks: CheckDefinition[],
): { runs: CheckRun[]; request: DocumentRef[] | null } {
  const gate = checks.find((check) => isBuiltin(check, "approval"));
  const documents = gate === undefined ? [] : approvalDocuments(root, state);
  const holding =
    gate !== undefined && approvalStatus(state, documents) !== "approved";
  const facts = specFacts(root, state.id);
  const designWork = isDesignWork(state);
  const others = new Map<string, CheckRun>();
  const held: string[] = [];
  for (const check of checks) {
    if (check === gate) continue;
    if (holding && !isDocumentCheck(check)) {
      held.push(check.id);
    } else if (!("builtin" in check)) {
      const plan = planCommand(root, check, facts.automated);
      others.set(check.id, runPlannedCheck(root, plan));
    } else if (check.builtin === "verification") {
      others.set(check.id, checkVerification(state, check.id, facts.needed));
    } else if (check.builtin === "spec-format") {
      others.set(
        check.id,
        checkSpecFormat(
          root,
          state.id,
          check.id,
          designWork,
          designWork
            ? (declared) => checkDeclaredEntrances(root, state, declared)
            : undefined,
        ),
      );
    } else if (check.builtin === "conventions") {
      others.set(check.id, checkConventions(root, state, check.id, designWork));
    } else if (check.builtin === "design-format") {
      others.set(check.id, checkDesign(root, state, check.id));
    } else if (check.builtin === "declared-changes") {
      others.set(
        check.id,
        checkDeclaredChanges(
          root,
          state,
          check.id,
          changedFilesOf(root, state).changedFiles,
        ),
      );
    } else if (check.builtin === "comments") {
      others.set(
        check.id,
        checkComments(
          root,
          check.id,
          changedFilesOf(root, state).changedFiles,
          workBase(root, state).point,
        ),
      );
    } else if (check.builtin === "criteria-tests") {
      others.set(
        check.id,
        checkCriteriaTests(
          root,
          check.id,
          facts.criteria,
          workFiles(root, state),
          workBase(root, state).point,
        ),
      );
    } else if (check.builtin === "feature-map") {
      others.set(
        check.id,
        checkFeatureMap(
          root,
          check.id,
          state.id,
          changedFilesOf(root, state).changedFiles,
          verifiedCriteria(state),
        ),
      );
    }
  }
  const ready = [...others.values()].every((run) => run.passed);
  const approval =
    gate === undefined
      ? null
      : checkApproval(
          state,
          gate.id,
          documents,
          ready,
          held,
          stageId === DESIGN_STAGE,
        );
  const asks = approval?.status === "none" || approval?.status === "changed";
  return {
    runs: checks.flatMap(
      (check) =>
        others.get(check.id) ?? (check === gate ? approval : null) ?? [],
    ),
    request: ready && asks && documents.length > 0 ? documents : null,
  };
}

export function approve(root: string, work: string | undefined) {
  const { state } = resolveWork(root, work);
  const { stage, checks } = resolveStage(root, openStage(state), state);
  if (!uses(checks, "approval")) {
    throw new EngineError(
      "approval-not-needed",
      `${stage.title} 단계는 사용자의 승인을 받지 않는다.`,
      "b58 next로 현재 단계의 지시문을 확인한다.",
    );
  }
  return withWorkLock(root, state.id, () => {
    const { state: fresh, nextSeq } = readWork(root, state.id);
    const request = fresh.approvalRequest;
    const documents = approvalDocuments(root, fresh);
    const result = {
      work: { id: state.id, title: state.title },
      stage: { id: stage.id, title: stage.title },
      approved: true,
      documents,
      next: "b58 report를 실행한다.",
    };
    if (approvalStatus(fresh, documents) === "approved") return result;
    const grant = takeGrant(root, state.id);
    if (request === null || fresh.current !== stage.id) {
      throw new EngineError(
        "approval-not-requested",
        "승인을 요청한 기록이 없다.",
        "b58 report를 실행한다. 형식 검사가 통과하면 엔진이 승인 요청을 기록한다.",
      );
    }
    if (!sameDocuments(request.documents, documents)) {
      throw new EngineError(
        "documents-changed",
        "승인을 요청한 뒤에 문서가 바뀌었다.",
        "b58 report를 다시 실행한다. 바뀐 문서를 사용자에게 보여 주고 다시 승인을 요청한 뒤 멈춘다.",
      );
    }
    // 지시문으로만 묻게 하면 에이전트가 빠뜨려도 알 수 없다. 고르지 않은 채로는 요구사항을 승인하지 않는다.
    if (stage.id === REQUIREMENTS_STAGE && needsCommentRule(root, fresh)) {
      throw new EngineError(
        "comments-not-chosen",
        "이 프로젝트의 주석 규칙을 아직 고르지 않아서 승인을 기록하지 않았다.",
        "사용자가 고른 값으로 b58 comments <off, new, all 중 하나>를 먼저 실행하고 b58 approve를 다시 실행한다. 주석 규칙을 묻지 않았으면 지금 묻고 멈춘다. 물었는데 사용자가 고르지 않고 승인만 했으면 off로 저장하고 사용자에게 알린다.",
      );
    }
    // 다시 승인을 요청할 때 바뀐 것을 계산하려고 승인한 문서의 요약을 함께 쓴다.
    const summary = summarizeSpec(root, state.id);
    if (grant === null || grant.request !== request.seq) {
      throw new EngineError(
        "approval-not-confirmed",
        "사용자가 승인 요청 뒤에 직접 입력했다는 기록이 없다. 이 기록은 Claude Code의 훅이 b58 approve 호출을 확인할 때 만든다.",
        "문서를 사용자에게 보여 주고 승인을 요청한 뒤 멈춘다. 사용자가 승인하면 그 턴에서 b58 approve를 실행한다.",
      );
    }
    appendEvent(root, state.id, {
      seq: nextSeq,
      at: new Date().toISOString(),
      type: "stage-approved",
      stage: stage.id,
      documents,
      session: grant.session,
      prompt: grant.prompt,
      origin: grant.origin,
      snapshot: summary === null ? null : snapshotSpec(summary),
    });
    return result;
  });
}

// 열린 작업을 그만둔 것으로 기록하고 닫는다. 엔진은 파일을 되돌리지 않는다.
// 이 작업을 시작한 뒤에 사용자가 직접 입력한 턴에서만 기록한다. 그 확인은 승인과 같이 PreToolUse 훅이 한다.
export function cancel(
  root: string,
  work: string | undefined,
  reason: string | undefined,
) {
  const { state } = resolveWork(root, work);
  openStage(state);
  return withWorkLock(root, state.id, () => {
    const { state: fresh, nextSeq } = readWork(root, state.id);
    const current = openStage(fresh);
    const grant = takeGrant(root, state.id);
    if (reason === undefined || reason.trim() === "") {
      throw new EngineError(
        "usage",
        "그만두는 이유가 없다.",
        'b58 cancel --reason "<이유>" 형식으로 실행한다. 사용자가 그만두라고 한 까닭이나 할 일이 없는 까닭을 쓴다.',
      );
    }
    if (grant === null || grant.request !== CANCEL_REQUEST) {
      throw new EngineError(
        "cancel-not-confirmed",
        "사용자가 이 작업을 시작한 뒤에 직접 입력했다는 기록이 없다. 이 기록은 Claude Code의 훅이 b58 cancel 호출을 확인할 때 만든다.",
        "그만둘지 사용자에게 묻고 멈춘다. 사용자가 그만두라고 답하면 그 턴에서 b58 cancel을 실행한다.",
      );
    }
    appendEvent(root, state.id, {
      seq: nextSeq,
      at: new Date().toISOString(),
      type: "work-cancelled",
      stage: current,
      reason: reason.trim(),
      session: grant.session,
      prompt: grant.prompt,
      origin: grant.origin,
    });
    const stages = loadStages(loadChecks());
    const title = stages.find((stage) => stage.id === current)?.title;
    return {
      work: { id: state.id, title: state.title },
      progress: progressOf(readWork(root, state.id).state),
      stage: { id: current, title: title ?? current },
      reason: reason.trim(),
      documents: hashDocuments(root, state.id).map((document) => document.path),
      ...changedFilesOf(root, fresh),
      next: "엔진은 파일을 되돌리지 않았다. 남은 변경을 사용자에게 알린다. changedFiles와 documents는 이 작업에서 바뀐 채로 남은 파일이다. changedBeforeStart는 시작 전부터 바뀌어 있던 파일이다. mergedSinceStart는 작업 중에 main에서 받아 와서 이 작업의 변경에서 뺀 커밋이다. changedFiles가 null이면 엔진이 바뀐 파일을 알 수 없다고 알린다.",
    };
  });
}

// 실패한 검사의 안내를 순서대로 모은다. 안내가 없는 검사는 출력을 보고 고치게 한다.
// 검증 검사의 안내는 b58 report를 실행할 때까지 말한다. 그 안내가 없을 때만 끝에 b58 report를 붙인다.
function explainFailure(failed: CheckRun[]): string {
  const guideOf = (run: CheckRun) => ("next" in run ? run.next : "");
  const unguided = failed
    .filter((run) => guideOf(run) === "")
    .map((run) => run.id);
  const guides = [...new Set(failed.map(guideOf).filter(Boolean))];
  const handsOff = failed.some(
    (run) => "builtin" in run && run.builtin === "verification",
  );
  return [
    unguided.length > 0
      ? `검사 ${unguided.join(", ")}의 출력이 알려 준 문제를 고친다.`
      : "",
    ...guides,
    handsOff ? "" : "그 뒤에 b58 report를 다시 실행한다.",
  ]
    .filter(Boolean)
    .join(" ");
}

// 판단 대기와 멈춤에서는 사용자가 직접 입력한 턴의 보고만 받는다. 받으면 실패 수를 처음부터 다시 센다.
// 그 확인은 승인과 같이 PreToolUse 훅이 한다.
function resumeRetry(
  root: string,
  opened: { state: WorkState; nextSeq: number },
): { state: WorkState; nextSeq: number } {
  if (opened.state.retry.since === null) return opened;
  const work = opened.state.id;
  return withWorkLock(root, work, () => {
    const { state, nextSeq } = readWork(root, work);
    const { since } = state.retry;
    const stage = openStage(state);
    if (since === null) return { state, nextSeq };
    const grant = takeGrant(root, work);
    if (grant === null || grant.request !== since.seq) {
      const waitsForUser = state.retry.status === "needs-user";
      throw new EngineError(
        waitsForUser ? "answer-needed" : "advice-needed",
        waitsForUser
          ? "작업이 멈춤 상태라서 검사를 실행하지 않았다. 사용자의 답을 기다린다."
          : "같은 검사가 거듭 실패해서 검사를 실행하지 않았다. 판단 에이전트의 판단을 기다린다.",
        retryOf(root, state)?.next ?? "",
      );
    }
    appendEvent(root, work, {
      seq: nextSeq,
      at: new Date().toISOString(),
      type: "retry-resumed",
      stage,
      session: grant.session,
      prompt: grant.prompt,
      origin: grant.origin,
    });
    return readWork(root, work);
  });
}

export function report(root: string, work: string | undefined) {
  const opened = resolveWork(root, work);
  const { stage, checks } = resolveStage(
    root,
    openStage(opened.state),
    opened.state,
  );
  const { state, nextSeq } = resumeRetry(root, opened);
  const { runs, request: asked } = runChecks(root, state, stage.id, checks);
  const passed = runs.every((run) => run.passed);
  const specPassed = runs.some(
    (run) => "builtin" in run && run.builtin === "spec-format" && run.passed,
  );
  // 고친 "바뀌는 곳"이 설계의 조건에 걸리는데 설계 문서가 없으면 설계 단계를 다시 연다. 이때는 승인을 요청하지 않는다.
  // 설계 문서를 쓴 뒤 설계 단계에서 함께 승인받는다.
  const reopen = passed ? null : planReopen(root, state, stage.id, specPassed);
  const request = reopen === null ? asked : null;
  // 요구사항 단계를 통과하고 설계의 조건에 걸리지 않으면 설계 단계를 건너뛴다.
  const skip = passed ? planSkip(root, state, stage.id) : null;
  // 승인 전에 문서를 고쳤을 때 앞의 요청과 비교하려고 요청한 문서의 요약을 함께 쓴다.
  const requested = request === null ? null : summarizeSpec(root, state.id);
  const records = withWorkLock(root, state.id, () => {
    if (readWork(root, state.id).nextSeq !== nextSeq) {
      throw new EngineError(
        "record-changed",
        `검사를 실행하는 동안 작업 ${state.id}의 기록이 바뀌었다.`,
        "b58 report를 다시 실행한다.",
      );
    }
    const written: CheckRecord[] = runs.map((run) => {
      const skipped = skipReason(run);
      return {
        id: run.id,
        passed: run.passed,
        exitCode: run.exitCode,
        evidence: writeEvidence(
          root,
          state.id,
          `${nextSeq}-${run.id}.json`,
          run,
        ),
        ...(skipped === null ? {} : { skipped: true, reason: skipped }),
      };
    });
    appendEvent(root, state.id, {
      seq: nextSeq,
      at: new Date().toISOString(),
      type: "stage-reported",
      stage: stage.id,
      passed,
      checks: written,
    });
    if (request !== null) {
      appendEvent(root, state.id, {
        seq: nextSeq + 1,
        at: new Date().toISOString(),
        type: "approval-requested",
        stage: stage.id,
        documents: request,
        snapshot: requested === null ? null : snapshotSpec(requested),
      });
    }
    if (reopen !== null) {
      appendEvent(root, state.id, {
        seq: nextSeq + 1,
        at: new Date().toISOString(),
        type: "stage-reopened",
        stage: stage.id,
        target: DESIGN_STAGE,
        reason: reopen.reason,
        conditions: reopen.conditions.map((item) => item.id),
      });
    }
    if (skip !== null) {
      appendEvent(root, state.id, {
        seq: nextSeq + 1,
        at: new Date().toISOString(),
        type: "stage-skipped",
        stage: DESIGN_STAGE,
        reason: skip,
      });
    }
    return written;
  });

  // 단계가 넘어갔거나 다시 열렸으면 진행 상황도 바뀐다. 기록을 쓴 뒤의 상태로 계산한다.
  const after = readWork(root, state.id).state;
  const retry = retryOf(root, after);
  const result = {
    work: { id: state.id, title: state.title },
    progress: progressOf(after),
    stage: { id: stage.id, title: stage.title },
    passed,
    checks: runs.map((run, index) => ({
      ...records[index],
      ...(run.passed
        ? {}
        : {
            timedOut: run.timedOut,
            error: run.error,
            output: summarizeOutput(run),
          }),
    })),
  };
  if (reopen !== null) {
    return {
      ...result,
      retry,
      waitingFor: null,
      review: null,
      nextStage: DESIGN_STAGE,
      reopened: { stage: DESIGN_STAGE, ...reopen },
      next: `엔진이 설계 단계를 다시 열었다. ${reopen.reason} b58 next를 실행해 설계 단계의 지시문을 받는다. 설계 문서를 쓰고 승인받은 뒤에 이 단계로 돌아온다.`,
    };
  }
  if (!passed) {
    const approval = runs.find(
      (run) => "builtin" in run && run.builtin === "approval",
    );
    const onlyApproval = runs.every((run) => run.passed || run === approval);
    // 승인 요청이 기록되어 있고 승인만 남았으면 고칠 것이 없다. 사용자의 답을 기다리는 상태다.
    const waiting =
      approval !== undefined &&
      "status" in approval &&
      onlyApproval &&
      (request !== null || approval.status === "waiting");
    const fix =
      approval !== undefined && "next" in approval && onlyApproval
        ? approval.next
        : explainFailure(runs.filter((run) => !run.passed && run !== approval));
    // 판단 대기와 멈춤에서는 고치지 않으므로 검사의 안내를 주지 않는다.
    const guide =
      retry === null || onlyApproval
        ? fix
        : retry.status === "retrying"
          ? `${fix} ${retry.next}`
          : retry.next;
    return {
      ...result,
      retry: retry === null ? null : { ...retry, next: guide },
      waitingFor: waiting ? ("approval" as const) : null,
      review:
        waiting && uses(checks, "spec-format")
          ? describeReview(root, state)
          : null,
      next: guide,
    };
  }
  const following = after.current;
  return {
    ...result,
    retry,
    waitingFor: null,
    review: null,
    nextStage: following,
    ...(skip === null
      ? {}
      : { skipped: { stage: DESIGN_STAGE, reason: skip } }),
    ...(following === null ? { summary: describeCompletion(root, after) } : {}),
    next:
      following === null
        ? "작업의 모든 단계가 끝났다. summary를 사용자에게 보고한다."
        : skip === null
          ? "b58 next를 실행해 다음 단계의 지시문을 받는다."
          : `엔진이 설계 단계를 건너뛰었다. ${skip} b58 next를 실행해 다음 단계의 지시문을 받는다.`,
  };
}

// 판단 에이전트가 읽을 막힌 검사와 증거 파일이다. 막힌 검사가 없으면 null이다.
function describeStuckWork(root: string, state: WorkState) {
  const checks = stuckReports(state.retry);
  if (checks.length === 0) return null;
  return {
    status: state.retry.status,
    checks,
    design: {
      exists: hasDesign(root, state),
      path: documentPaths(state.id).design,
    },
  };
}

export function brief(root: string, work: string | undefined) {
  const { state } = resolveWork(root, work);
  const spec = summarizeSpec(root, state.id);
  const stuck = describeStuckWork(root, state);
  // 막힌 검사가 문서의 형식 검사여도 판단 에이전트가 증거를 읽을 수 있게 한다.
  if (spec === null && stuck === null) {
    throw new EngineError(
      "spec-unavailable",
      `작업 ${state.id}의 요구사항 문서가 없거나 형식 검사를 통과하지 않는다.`,
      "b58 report로 형식 검사의 문제를 확인하고 고친다.",
    );
  }
  const changes = changedFilesOf(root, state);
  const criteria = spec?.criteria ?? [];
  return {
    work: { id: state.id, title: state.title },
    purpose: spec?.purpose ?? null,
    size: spec?.size ?? null,
    stuck,
    criteria: criteria
      .filter((criterion) => criterion.method === EXECUTION_CHECK)
      .map(({ id, requirements, given, when, then }) => ({
        id,
        requirements,
        given,
        when,
        then,
      })),
    tests: idsWith(criteria, AUTOMATED_TEST),
    userChecks: idsWith(criteria, USER_CHECK),
    // 사용자가 만들지 않기로 한 것과 가정이다. 검증 에이전트가 이것 때문에 생기는 문제를 판정에 넣지 않게 한다.
    outOfScope: spec?.outOfScope ?? [],
    assumptions: (spec?.assumptions ?? []).map(({ id, text }) => ({
      id,
      text,
    })),
    // 앞의 검증 에이전트가 찾은 문제다. 새 검증 에이전트가 고친 쪽의 말 없이 직접 다시 확인한다.
    earlierProblems: state.verificationProblems,
    ...changes,
    // 바뀐 제품 코드 파일에 닿는 지도와 그 지도에 남은 앞 작업의 실행 확인 기준이다. 검증 에이전트가 다시 실행한다.
    features: describeEarlierMaps(root, state, changes.changedFiles),
    documents: hashDocuments(root, state.id).map((document) => document.path),
  };
}

export function recordVerification(
  root: string,
  work: string,
  details: VerdictDetails,
  agent: string | null,
  message: string,
): void {
  const { verdict, criteria, missing, duplicated, outOfScope, problems } =
    details;
  withWorkLock(root, work, () => {
    const { state, nextSeq } = readWork(root, work);
    if (state.current === null) return;
    const evidence = writeEvidence(root, work, `${nextSeq}-verdict.json`, {
      verdict,
      agent,
      message,
    });
    appendEvent(root, work, {
      seq: nextSeq,
      at: new Date().toISOString(),
      type: "verification-recorded",
      stage: state.current,
      verdict,
      agent,
      evidence,
      criteria,
      missing,
      duplicated,
      outOfScope,
      problems,
    });
  });
}

export function recordAdvice(
  root: string,
  work: string,
  { advice, cause, attempt, check }: Omit<ParsedAdvice, "work">,
  agent: string | null,
  message: string,
): void {
  withWorkLock(root, work, () => {
    const { state, nextSeq } = readWork(root, work);
    if (state.current === null || state.retry.status !== "needs-advice") return;
    const evidence = writeEvidence(root, work, `${nextSeq}-advice.json`, {
      advice,
      agent,
      message,
    });
    appendEvent(root, work, {
      seq: nextSeq,
      at: new Date().toISOString(),
      type: "advice-recorded",
      stage: state.current,
      advice,
      cause,
      attempt,
      check,
      agent,
      evidence,
    });
  });
}

export function status(root: string, work: string | undefined) {
  const ids = work === undefined ? listWorks(root) : [work];
  // 승인과 승인 요청에 저장한 문서의 요약은 바뀐 것을 계산할 때만 쓴다. 단계마다 통과한 보고는 요약을 만들 때만 쓴다. 상태 출력에서는 뺀다.
  const works = ids.map((id) => {
    const state: Partial<WorkState> = { ...readWork(root, id).state };
    const approval = state.approval ?? null;
    delete state.requests;
    delete state.passedReports;
    // 시작할 때의 프로젝트 상태는 개발 뒤에 비교할 때만 쓴다.
    delete state.project;
    return {
      ...state,
      approval:
        approval === null
          ? null
          : {
              at: approval.at,
              stage: approval.stage,
              documents: approval.documents,
              origin: approval.origin,
            },
    };
  });
  return { root, works };
}

// b58 status --text가 출력하는 사람용 표다. 기록을 읽기만 한다.
export function statusTable(root: string, work: string | undefined): string {
  const ids = work === undefined ? listWorks(root) : [work];
  return statusText(ids.map((id) => readWork(root, id).state));
}
