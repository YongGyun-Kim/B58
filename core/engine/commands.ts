import {
  approvalStatus,
  checkApproval,
  checkSpecFormat,
  checkVerification,
  readCommandOverrides,
  runCheck,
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
import { EngineError } from "./errors.ts";
import { takeGrant } from "./local.ts";
import {
  appendEvent,
  listOpenWorks,
  listWorks,
  readWork,
  rootForNewRecord,
  withWorkLock,
  workExists,
  writeEvidence,
  type CheckRecord,
  type DocumentRef,
  type Verdict,
  type WorkState,
} from "./record.ts";
import {
  documentPaths,
  hashDocuments,
  sameDocuments,
  summarizeSpec,
  USER_CHECK,
  type SpecSummary,
} from "./spec.ts";
import { VERSION } from "./version.ts";

export const WORK_ID = /^[a-z0-9][a-z0-9-]{1,39}$/;

type StageChecks = { stage: StageDefinition; checks: CheckDefinition[] };

type Review = Omit<SpecSummary, "criteria"> & {
  userChecks: { id: string; then: string[] }[];
  documents: string[];
};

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

function resolveStage(root: string, stageId: string): StageChecks {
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
  const checks = stage.checks.flatMap((id): CheckDefinition[] => {
    const definition = definitions.get(id);
    if (definition === undefined) return [];
    if ("builtin" in definition) return [definition];
    return [
      { ...definition, command: overrides.get(id) ?? definition.command },
    ];
  });
  return { stage, checks };
}

function uses(checks: CheckDefinition[], builtin: BuiltinCheck): boolean {
  return checks.some(
    (check) => "builtin" in check && check.builtin === builtin,
  );
}

function describeReview(root: string, work: string): Review | null {
  const summary = summarizeSpec(root, work);
  if (summary === null) return null;
  const { criteria, ...rest } = summary;
  return {
    ...rest,
    userChecks: criteria
      .filter((criterion) => criterion.method === USER_CHECK)
      .map(({ id, then }) => ({ id, then })),
    documents: hashDocuments(root, work).map((document) => document.path),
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
    approved: "사용자가 문서를 승인했다. b58 report를 실행한다.",
  };
  return {
    status,
    requestedAt: state.approvalRequest?.at ?? null,
    approvedAt: state.approval?.at ?? null,
    next: steps[status],
  };
}

export function next(root: string, work: string | undefined) {
  const { state } = resolveWork(root, work);
  const summary = { id: state.id, title: state.title };
  if (state.current === null) {
    return { work: summary, done: true, completedAt: state.completedAt };
  }
  const { stage, checks } = resolveStage(root, state.current);
  const last = state.lastReport;
  const written = hashDocuments(root, state.id);
  return {
    work: summary,
    done: false,
    stage: { id: stage.id, title: stage.title },
    instruction: stage.instruction,
    checks,
    ...(uses(checks, "spec-format") || written.length > 0
      ? { documents: documentPaths(state.id) }
      : {}),
    ...(uses(checks, "approval")
      ? { approval: describeApproval(state, written) }
      : {}),
    lastAttempt: last !== null && last.stage === stage.id ? last : null,
    verification: state.verification,
    after:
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
  appendEvent(root, work, {
    seq: 1,
    at: new Date().toISOString(),
    type: "work-started",
    work,
    title: title.trim(),
    stages,
    engine: VERSION,
  });
  return next(root, work);
}

function runChecks(
  root: string,
  state: WorkState,
  checks: CheckDefinition[],
): { runs: CheckRun[]; request: DocumentRef[] | null } {
  const documents = uses(checks, "approval")
    ? hashDocuments(root, state.id)
    : [];
  const others = new Map<string, CheckRun>();
  for (const check of checks) {
    if (!("builtin" in check)) {
      others.set(check.id, runCheck(root, check.id, check.command));
    } else if (check.builtin === "verification") {
      others.set(check.id, checkVerification(state, check.id));
    } else if (check.builtin === "spec-format") {
      others.set(check.id, checkSpecFormat(root, state.id, check.id));
    }
  }
  const ready = [...others.values()].every((run) => run.passed);
  const gate = checks.find(
    (check) => "builtin" in check && check.builtin === "approval",
  );
  const approval =
    gate === undefined ? null : checkApproval(state, gate.id, documents, ready);
  const asks = approval?.status === "none" || approval?.status === "changed";
  return {
    runs: checks.flatMap((check) => others.get(check.id) ?? approval ?? []),
    request: ready && asks && documents.length > 0 ? documents : null,
  };
}

export function approve(root: string, work: string | undefined) {
  const { state } = resolveWork(root, work);
  if (state.current === null) {
    throw new EngineError(
      "work-completed",
      `이미 끝난 작업이다: ${state.id}`,
      "b58 status로 상태를 확인한다.",
    );
  }
  const { stage, checks } = resolveStage(root, state.current);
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
    const documents = hashDocuments(root, state.id);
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
    });
    return result;
  });
}

export function report(root: string, work: string | undefined) {
  const { state, nextSeq } = resolveWork(root, work);
  if (state.current === null) {
    throw new EngineError(
      "work-completed",
      `이미 끝난 작업이다: ${state.id}`,
      "b58 status로 상태를 확인한다.",
    );
  }
  const { stage, checks } = resolveStage(root, state.current);
  const { runs, request } = runChecks(root, state, checks);
  const passed = runs.every((run) => run.passed);
  const records = withWorkLock(root, state.id, () => {
    if (readWork(root, state.id).nextSeq !== nextSeq) {
      throw new EngineError(
        "record-changed",
        `검사를 실행하는 동안 작업 ${state.id}의 기록이 바뀌었다.`,
        "b58 report를 다시 실행한다.",
      );
    }
    const written: CheckRecord[] = runs.map((run) => ({
      id: run.id,
      passed: run.passed,
      exitCode: run.exitCode,
      evidence: writeEvidence(root, state.id, `${nextSeq}-${run.id}.json`, run),
    }));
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
      });
    }
    return written;
  });

  const result = {
    work: { id: state.id, title: state.title },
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
    return {
      ...result,
      waitingFor: waiting ? ("approval" as const) : null,
      review:
        waiting && uses(checks, "spec-format")
          ? describeReview(root, state.id)
          : null,
      next:
        approval !== undefined && "next" in approval && onlyApproval
          ? approval.next
          : "실패한 검사가 알려 준 문제를 고친 뒤 b58 report를 다시 실행한다.",
    };
  }
  const following = readWork(root, state.id).state.current;
  return {
    ...result,
    waitingFor: null,
    review: null,
    nextStage: following,
    next:
      following === null
        ? "작업의 모든 단계가 끝났다."
        : "b58 next를 실행해 다음 단계의 지시문을 받는다.",
  };
}

export function recordVerification(
  root: string,
  work: string,
  verdict: Verdict,
  agent: string | null,
  message: string,
): void {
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
    });
  });
}

export function status(root: string, work: string | undefined) {
  const ids = work === undefined ? listWorks(root) : [work];
  return { root, works: ids.map((id) => readWork(root, id).state) };
}
