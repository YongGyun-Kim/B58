import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { EngineError, isRecord, isStringArray } from "./errors.ts";

export const RECORD_DIR = ".b58";

export type CheckRecord = {
  id: string;
  passed: boolean;
  exitCode: number | null;
  evidence: string;
};

export type WorkStarted = {
  seq: number;
  at: string;
  type: "work-started";
  work: string;
  title: string;
  stages: string[];
  engine: string;
};

export type StageReported = {
  seq: number;
  at: string;
  type: "stage-reported";
  stage: string;
  passed: boolean;
  checks: CheckRecord[];
};

export type WorkEvent = WorkStarted | StageReported;

export type StageStatus = "pending" | "active" | "completed";

export type WorkState = {
  id: string;
  title: string;
  startedAt: string;
  completedAt: string | null;
  current: string | null;
  stages: { id: string; status: StageStatus; completedAt: string | null }[];
  lastReport: {
    at: string;
    stage: string;
    passed: boolean;
    checks: CheckRecord[];
  } | null;
};

export function findRoot(start: string): string | null {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, RECORD_DIR))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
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
    typeof value.evidence === "string"
  );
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
    if (
      typeof work === "string" &&
      typeof title === "string" &&
      isStringArray(stages) &&
      stages.length > 0 &&
      typeof engine === "string"
    ) {
      return { seq, at, type: "work-started", work, title, stages, engine };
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
  throw corrupt(file, `${where}의 형식이 맞지 않는다.`);
}

function reduce(file: string, events: WorkEvent[]): WorkState {
  const first = events[0];
  if (first === undefined || first.type !== "work-started") {
    throw corrupt(file, "첫 사건이 작업 시작이 아니다.");
  }
  const state: WorkState = {
    id: first.work,
    title: first.title,
    startedAt: first.at,
    completedAt: null,
    current: first.stages[0] ?? null,
    stages: first.stages.map((id, index) => ({
      id,
      status: index === 0 ? "active" : "pending",
      completedAt: null,
    })),
    lastReport: null,
  };
  for (const event of events.slice(1)) {
    if (event.type !== "stage-reported" || event.stage !== state.current) {
      throw corrupt(file, `${event.seq}번째 사건이 현재 단계와 맞지 않는다.`);
    }
    const { at, stage, passed, checks } = event;
    state.lastReport = { at, stage, passed, checks };
    if (!passed) continue;
    const index = state.stages.findIndex((item) => item.id === stage);
    const done = state.stages[index];
    if (done === undefined)
      throw corrupt(file, `단계 목록에 없는 단계다: ${stage}`);
    done.status = "completed";
    done.completedAt = at;
    const following = state.stages[index + 1];
    if (following === undefined) {
      state.current = null;
      state.completedAt = at;
    } else {
      following.status = "active";
      state.current = following.id;
    }
  }
  return state;
}

export function readWork(
  root: string,
  work: string,
): { state: WorkState; nextSeq: number } {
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
  return { state, nextSeq: events.length + 1 };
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
