import {
  checkVerification,
  readCommandOverrides,
  runCheck,
  summarizeOutput,
} from "./checks.ts";
import {
  loadChecks,
  loadStages,
  type CheckDefinition,
  type StageDefinition,
} from "./definitions.ts";
import { EngineError } from "./errors.ts";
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
  type Verdict,
  type WorkState,
} from "./record.ts";
import { VERSION } from "./version.ts";

export const WORK_ID = /^[a-z0-9][a-z0-9-]{1,39}$/;

type StageChecks = { stage: StageDefinition; checks: CheckDefinition[] };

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

export function next(root: string, work: string | undefined) {
  const { state } = resolveWork(root, work);
  const summary = { id: state.id, title: state.title };
  if (state.current === null) {
    return { work: summary, done: true, completedAt: state.completedAt };
  }
  const { stage, checks } = resolveStage(root, state.current);
  const last = state.lastReport;
  return {
    work: summary,
    done: false,
    stage: { id: stage.id, title: stage.title },
    instruction: stage.instruction,
    checks,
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
  const runs = checks.map((check) =>
    "builtin" in check
      ? checkVerification(state, check.id)
      : runCheck(root, check.id, check.command),
  );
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
    return {
      ...result,
      next: "실패한 검사가 알려 준 문제를 고친 뒤 b58 report를 다시 실행한다.",
    };
  }
  const following = readWork(root, state.id).state.current;
  return {
    ...result,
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
