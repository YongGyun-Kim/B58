import { spawnSync } from "node:child_process";
import { readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { renderDashboard } from "./dashboard-page.ts";
import { builtinCheckIds } from "./definitions.ts";
import { DESIGN_STAGE } from "./design.ts";
import { listEntrances } from "./features.ts";
import { ensureLocalDir } from "./local.ts";
import {
  countPhases,
  endedAt,
  orderForPeople,
  PHASE_LABELS,
  phaseOf,
  progressOf,
  STAGE_LABELS,
  stageColumns,
  stageTitles,
  stageView,
  type StageView,
  type WorkPhase,
} from "./progress.ts";
import {
  listWorks,
  readWorkEvents,
  RECORD_DIR,
  type Verdict,
  type WorkEvent,
  type WorkState,
} from "./record.ts";
import { ADVICE_LABELS, describeStuck } from "./retry.ts";
import { WORK_DOCS_DIR } from "./spec.ts";
import { VERSION } from "./version.ts";

// 기록을 읽어 정적 HTML 한 파일을 쓴다. 서버를 띄우지 않고 기록을 쓰거나 잠그지 않는다(D36).

export const DASHBOARD_FILE = `${RECORD_DIR}/local/dashboard.html`;
// 대시보드 파일에서 프로젝트의 최상위 폴더로 가는 상대 경로다. 링크는 모두 이 경로로 시작한다.
const TO_ROOT = "../../";
const OPEN_TIMEOUT_MS = 10_000;

const VERDICT_LABELS: Record<Verdict, string> = {
  pass: "통과",
  issues: "문제 있음",
  incomplete: "판정 없음",
};

export type DashboardLink = { name: string; href: string };

export type DashboardStage = {
  id: string;
  title: string;
  status: StageView;
  label: string;
  // 이 단계에 머문 시간의 합이다. 다시 열린 단계는 머문 구간을 모두 더한다. 건너뛰었거나 아직 들어가지 않은 단계는 null이다.
  durationMs: number | null;
  // 지금 단계라서 만든 시각까지의 시간이다.
  ongoing: boolean;
  // 승인 검사 말고 다른 검사가 실패한 보고의 수다. 승인을 기다리는 보고는 세지 않는다.
  failedReports: number;
  failedChecks: string[];
};

// 승인 요청, 승인, 건너뜀, 다시 열림, 검증 판정, 판단, 답 대기, 이어서 함, 그만둠의 기록이다. 시각 순서다.
export type DashboardEntry = {
  at: string;
  stage: string;
  label: string;
  text: string | null;
  problems: string[];
};

export type DashboardWork = {
  id: string;
  title: string;
  engine: string;
  phase: WorkPhase;
  phaseLabel: string;
  progress: string;
  startedAt: string;
  endedAt: string | null;
  // 카드가 가리키는 단계다. 열린 작업은 지금 단계, 그만둔 작업은 그만둔 단계다. 끝난 작업은 null이다.
  stage: string | null;
  // 보드에서 지금 칸에 들어간 시각이다. 열린 작업은 지금 단계에 마지막으로 들어간 시각이고, 닫힌 작업은 닫힌 시각이다.
  enteredAt: string;
  // 지금 단계에서 사용자의 승인을 기다리는지다. awaitingApprovalOf가 기록으로 판단한다.
  awaitingApproval: boolean;
  // 같은 검사가 거듭 실패해서 멈췄고 사용자의 답을 기다리는지다. 승인 대기와 겹치지 않는다.
  awaitingAnswer: boolean;
  // 작업 전체에서 센 실패한 보고의 수다. 단계마다 센 failedReports의 합이다. 보드의 "실패 있음" 필터가 쓴다(D39).
  failedReports: number;
  // 설계 단계의 상태가 완료인지다. 설계를 건너뛰었거나, 다시 열려 진행 중이거나, 설계 단계가 없는 작업은 false다.
  designed: boolean;
  // 마지막 기록의 시각이다. 엔진은 닫힌 작업에 기록을 더하지 않으므로 닫힌 작업은 닫힌 시각과 같다. 보드의 기간 필터가 쓴다.
  lastEventAt: string;
  stages: DashboardStage[];
  entries: DashboardEntry[];
  documents: DashboardLink[];
  maps: DashboardLink[];
};

// 보드의 칸 하나다. works는 이 칸에 둔 작업의 ID이고 칸 안의 순서대로다.
export type DashboardColumn = {
  kind: "stage" | "completed" | "cancelled";
  // 단계 칸이면 단계 ID다. 끝남 칸과 그만둠 칸은 null이다.
  stage: string | null;
  title: string;
  works: string[];
};

export type DashboardData = {
  project: string;
  generatedAt: string;
  engine: string;
  counts: Record<WorkPhase, number>;
  columns: DashboardColumn[];
  works: DashboardWork[];
};

type Timing = {
  entered: boolean;
  durationMs: number;
  ongoing: boolean;
  failedReports: number;
  failedChecks: string[];
};

// 승인 검사가 아닌 검사가 실패한 보고다. 승인을 기다리느라 통과하지 않은 보고는 여기에 들지 않는다.
function failedChecksOf(
  event: WorkEvent,
  approvalChecks: Set<string>,
): string[] {
  if (event.type !== "stage-reported" || event.passed) return [];
  return event.checks
    .filter((check) => !check.passed && !approvalChecks.has(check.id))
    .map((check) => check.id);
}

// 사건을 순서대로 따라가며 단계마다 머문 시간과 실패한 보고를 센다.
function timingsOf(
  events: WorkEvent[],
  stages: string[],
  now: number,
  approvalChecks: Set<string>,
): Map<string, Timing> {
  const timings = new Map<string, Timing>(
    stages.map((id) => [
      id,
      {
        entered: false,
        durationMs: 0,
        ongoing: false,
        failedReports: 0,
        failedChecks: [],
      },
    ]),
  );
  const cursor: { stage: string | null; since: number } = {
    stage: null,
    since: 0,
  };
  const enter = (stage: string | undefined, at: string) => {
    cursor.stage = stage ?? null;
    cursor.since = Date.parse(at);
    const timing = stage === undefined ? undefined : timings.get(stage);
    if (timing !== undefined) timing.entered = true;
  };
  const leave = (at: string) => {
    const timing =
      cursor.stage === null ? undefined : timings.get(cursor.stage);
    if (timing !== undefined) {
      timing.durationMs += Math.max(0, Date.parse(at) - cursor.since);
    }
    cursor.stage = null;
  };
  const advance = (stage: string, at: string) => {
    leave(at);
    enter(stages[stages.indexOf(stage) + 1], at);
  };
  for (const event of events) {
    if (event.type === "work-started") {
      enter(event.stages[0], event.at);
    } else if (event.type === "stage-skipped") {
      advance(event.stage, event.at);
    } else if (event.type === "stage-reopened") {
      leave(event.at);
      enter(event.target, event.at);
    } else if (event.type === "work-cancelled") {
      leave(event.at);
    } else if (event.type === "stage-reported") {
      if (event.passed) {
        advance(event.stage, event.at);
        continue;
      }
      const failed = failedChecksOf(event, approvalChecks);
      const timing = timings.get(event.stage);
      if (timing === undefined || failed.length === 0) continue;
      timing.failedReports += 1;
      for (const id of failed) {
        if (!timing.failedChecks.includes(id)) timing.failedChecks.push(id);
      }
    }
  }
  const open = cursor.stage === null ? undefined : timings.get(cursor.stage);
  if (open !== undefined) {
    open.durationMs += Math.max(0, now - cursor.since);
    open.ongoing = true;
  }
  return timings;
}

// 지금 단계에서 사용자의 승인을 기다리는지 기록으로 판단한다. 마지막 승인 요청 뒤에 승인이 없으면 기다린다.
// 승인 뒤에 문서가 바뀌면 엔진이 같은 단계에서 승인을 다시 요청한다. 그 요청 뒤에 승인이 없으면 다시 기다린다.
// 요청 뒤의 보고에서 승인 검사가 아닌 검사가 실패하면 기다리지 않는다. 에이전트가 먼저 고칠 것이 있다. report의 waitingFor와 같은 기준이다.
// 엔진이 단계를 넘기거나, 건너뛰거나, 다시 열거나, 작업을 그만두면 그 앞의 요청은 지금 단계의 요청이 아니다.
function awaitingApprovalOf(
  events: WorkEvent[],
  approvalChecks: Set<string>,
): boolean {
  let waiting = false;
  for (const event of events) {
    if (event.type === "approval-requested") {
      waiting = true;
    } else if (event.type === "stage-reported") {
      if (event.passed || failedChecksOf(event, approvalChecks).length > 0) {
        waiting = false;
      }
    } else if (
      event.type === "stage-approved" ||
      event.type === "stage-skipped" ||
      event.type === "stage-reopened" ||
      event.type === "work-cancelled"
    ) {
      waiting = false;
    }
  }
  return waiting;
}

// 열린 작업이 지금 단계에 마지막으로 들어간 시각이다. 단계를 넘기거나, 건너뛰거나, 다시 연 사건이 마지막으로 단계를 바꾼다.
function enteredAtOf(state: WorkState, events: WorkEvent[]): string {
  const ended = endedAt(state);
  if (ended !== null) return ended;
  const moves = events.filter(
    (event) =>
      event.type === "work-started" ||
      event.type === "stage-skipped" ||
      event.type === "stage-reopened" ||
      (event.type === "stage-reported" && event.passed),
  );
  return moves.at(-1)?.at ?? state.startedAt;
}

// 작업을 멈춤 상태로 만든 사건이면 그 사건의 줄 바로 뒤에 답 대기 줄을 둔다.
function entriesOf(
  events: WorkEvent[],
  holds: WorkState["holds"],
  title: (stage: string) => string,
): DashboardEntry[] {
  return events.flatMap((event): DashboardEntry[] => {
    const hold = holds.find((item) => item.seq === event.seq);
    const entries = entriesOfEvent(event, title);
    if (hold === undefined) return entries;
    const stage = title(hold.stage);
    const text = describeStuck(hold.checks);
    return [
      ...entries,
      { at: hold.at, stage, label: "답 대기", text, problems: [] },
    ];
  });
}

function entriesOfEvent(
  event: WorkEvent,
  title: (stage: string) => string,
): DashboardEntry[] {
  if (event.type === "work-started") return [];
  const base = { at: event.at, stage: title(event.stage), problems: [] };
  if (event.type === "approval-requested") {
    return [{ ...base, label: "승인 요청", text: null }];
  }
  if (event.type === "stage-approved") {
    return [{ ...base, label: "승인", text: null }];
  }
  if (event.type === "stage-skipped") {
    return [{ ...base, label: "건너뜀", text: event.reason }];
  }
  if (event.type === "stage-reopened") {
    const label = `다시 열림 (${title(event.stage)}에서)`;
    return [{ ...base, stage: title(event.target), label, text: event.reason }];
  }
  if (event.type === "work-cancelled") {
    return [{ ...base, label: "그만둠", text: event.reason }];
  }
  if (event.type === "advice-recorded") {
    const label = `판단: ${ADVICE_LABELS[event.advice]}`;
    return [{ ...base, label, text: event.cause === "" ? null : event.cause }];
  }
  if (event.type === "retry-resumed") {
    return [{ ...base, label: "이어서 함", text: null }];
  }
  if (event.type === "stage-reported") return [];
  const count = (result: string) =>
    event.criteria.filter((item) => item.result === result).length;
  return [
    {
      ...base,
      label: `검증 판정: ${VERDICT_LABELS[event.verdict]}`,
      text: `기준 통과 ${count("pass")}, 실패 ${count("fail")}, 확인 못 함 ${count("unverified")}`,
      problems: event.problems,
    },
  ];
}

// 경로의 마디마다 퍼센트 인코딩한다. encodeURIComponent가 남기는 !'()*도 바꾼다.
function linkTo(path: string): string {
  const encode = (part: string) =>
    encodeURIComponent(part).replace(
      /[!'()*]/g,
      (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  return TO_ROOT + path.split("/").map(encode).join("/");
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

// docs/work/<작업 ID>/에 있는 파일이다. 점으로 시작하는 파일은 뺀다.
function documentLinks(root: string, work: string): DashboardLink[] {
  const dir = `${WORK_DOCS_DIR}/${work}`;
  let names: string[];
  try {
    names = readdirSync(join(root, dir));
  } catch {
    return [];
  }
  return names
    .filter((name) => !name.startsWith(".") && isFile(join(root, dir, name)))
    .sort()
    .map((name) => ({ name, href: linkTo(`${dir}/${name}`) }));
}

function describeWork(
  root: string,
  state: WorkState,
  events: WorkEvent[],
  context: {
    now: number;
    titles: Map<string, string>;
    maps: ReturnType<typeof listEntrances>;
    approvalChecks: Set<string>;
  },
): DashboardWork {
  const { now, titles, maps, approvalChecks } = context;
  const title = (stage: string) => titles.get(stage) ?? stage;
  const ids = state.stages.map((stage) => stage.id);
  const timings = timingsOf(events, ids, now, approvalChecks);
  const first = events[0];
  const phase = phaseOf(state);
  let failedReports = 0;
  for (const timing of timings.values()) failedReports += timing.failedReports;
  return {
    id: state.id,
    title: state.title,
    engine: first?.type === "work-started" ? first.engine : "",
    phase,
    phaseLabel: PHASE_LABELS[phase],
    progress: progressOf(state, titles),
    stage: state.cancelled?.stage ?? state.current,
    startedAt: state.startedAt,
    endedAt: endedAt(state),
    enteredAt: enteredAtOf(state, events),
    awaitingApproval: awaitingApprovalOf(events, approvalChecks),
    awaitingAnswer:
      state.current !== null && state.retry.status === "needs-user",
    failedReports,
    designed: stageView(state, DESIGN_STAGE) === "completed",
    lastEventAt: events.at(-1)?.at ?? state.startedAt,
    stages: ids.map((id) => {
      const status = stageView(state, id);
      const timing = timings.get(id);
      const measured =
        timing !== undefined && timing.entered && status !== "skipped";
      return {
        id,
        title: title(id),
        status,
        label: STAGE_LABELS[status],
        durationMs: measured ? timing.durationMs : null,
        ongoing: timing?.ongoing ?? false,
        failedReports: timing?.failedReports ?? 0,
        failedChecks: timing?.failedChecks ?? [],
      };
    }),
    entries: entriesOf(events, state.holds, title),
    documents: documentLinks(root, state.id),
    // 기능 지도의 "바꾼 작업"에 이 작업 ID가 있는 지도다. 기능 지도 검사가 이 작업이 바꾼 지도에 ID를 쓰게 한다.
    maps: maps
      .filter((map) => map.works.includes(state.id))
      .map((map) => ({ name: map.name, href: linkTo(map.path) })),
  };
}

// 보드의 칸이다. 단계 칸은 이 엔진의 단계 순서대로 두고, 이 엔진에 없는 단계는 그 뒤에 둔다. 끝남과 그만둠은 맨 뒤다.
// 열린 작업은 지금 단계의 칸에 둔다. 칸 안에서는 최근에 그 칸에 들어간 작업부터 둔다.
// 시각은 모두 toISOString()의 UTC 문자열이라서 글자로 비교한다.
function boardColumns(
  works: DashboardWork[],
  stages: string[],
  titles: Map<string, string>,
): DashboardColumn[] {
  const idsIn = (inColumn: (work: DashboardWork) => boolean) =>
    works
      .filter(inColumn)
      .sort(
        (a, b) =>
          b.enteredAt.localeCompare(a.enteredAt) || a.id.localeCompare(b.id),
      )
      .map((work) => work.id);
  const closed = (kind: "completed" | "cancelled"): DashboardColumn => ({
    kind,
    stage: null,
    title: PHASE_LABELS[kind],
    works: idsIn((work) => work.phase === kind),
  });
  return [
    ...stages.map((stage): DashboardColumn => ({
      kind: "stage",
      stage,
      title: titles.get(stage) ?? stage,
      works: idsIn((work) => work.phase === "open" && work.stage === stage),
    })),
    closed("completed"),
    closed("cancelled"),
  ];
}

export function dashboardData(root: string, now = new Date()): DashboardData {
  const titles = stageTitles();
  const maps = listEntrances(root);
  const records = listWorks(root).map((id) => readWorkEvents(root, id));
  const eventsOf = new Map(
    records.map((record) => [record.state.id, record.events]),
  );
  const ordered = orderForPeople(records.map((record) => record.state));
  const approvalChecks = builtinCheckIds("approval");
  const context = { now: now.getTime(), titles, maps, approvalChecks };
  const works = ordered.map((state) =>
    describeWork(root, state, eventsOf.get(state.id) ?? [], context),
  );
  return {
    project: basename(root),
    generatedAt: now.toISOString(),
    engine: VERSION,
    counts: countPhases(ordered),
    columns: boardColumns(works, stageColumns(ordered, titles), titles),
    works,
  };
}

function openInBrowser(file: string): {
  opened: boolean;
  reason: string | null;
} {
  const command =
    process.platform === "darwin"
      ? "open"
      : process.platform === "linux"
        ? "xdg-open"
        : null;
  if (command === null) {
    return {
      opened: false,
      reason: `이 운영체제(${process.platform})에서 파일을 여는 명령을 모른다.`,
    };
  }
  const result = spawnSync(command, [file], {
    stdio: "ignore",
    timeout: OPEN_TIMEOUT_MS,
  });
  if (result.error !== undefined) {
    return {
      opened: false,
      reason: `${command} 명령을 실행하지 못했다: ${result.error.message}`,
    };
  }
  if (result.status !== 0) {
    return {
      opened: false,
      reason: `${command} 명령이 종료 코드 ${result.status ?? "없음"}로 끝났다.`,
    };
  }
  return { opened: true, reason: null };
}

// 파일은 같은 폴더의 임시 파일에 쓰고 이름을 바꾼다. dashboard.html이 링크여도 링크를 따라가지 않고 링크를 바꾼다.
// 기록 폴더와 local 폴더가 링크인지는 ensureLocalDir가 확인한다.
function writeDashboardFile(root: string, html: string): string {
  ensureLocalDir(root);
  const file = join(root, DASHBOARD_FILE);
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temporary, html, { flag: "wx" });
  renameSync(temporary, file);
  return file;
}

export function dashboard(root: string, open: boolean) {
  const data = dashboardData(root);
  const file = writeDashboardFile(root, renderDashboard(data));
  const result = open
    ? openInBrowser(file)
    : { opened: false, reason: "--no-open 옵션을 받아서 열지 않았다." };
  const again =
    "기록이 바뀐 뒤에 다시 보려면 b58 dashboard를 다시 실행한다. 파일은 저절로 바뀌지 않는다.";
  return {
    path: file,
    opened: result.opened,
    reason: result.reason,
    works: data.counts,
    next: result.opened
      ? `브라우저에 대시보드를 열었다. ${again}`
      : `브라우저에서 path의 파일을 연다. ${again}`,
  };
}
