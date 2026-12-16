import { spawnSync } from "node:child_process";
import {
  lstatSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { renderDashboard } from "./dashboard-page.ts";
import { builtinCheckIds } from "./definitions.ts";
import { listEntrances } from "./features.ts";
import { EngineError } from "./errors.ts";
import { ensureLocalDir } from "./local.ts";
import {
  countPhases,
  endedAt,
  orderForPeople,
  PHASE_LABELS,
  phaseOf,
  progressOf,
  STAGE_LABELS,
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

// 승인 요청, 승인, 건너뜀, 다시 열림, 검증 판정, 그만둠의 기록이다. 시각 순서다.
export type DashboardEntry = {
  at: string;
  stage: string;
  label: string;
  text: string | null;
  problems: string[];
};

export type DashboardWork = {
  anchor: string;
  id: string;
  title: string;
  engine: string;
  phase: WorkPhase;
  phaseLabel: string;
  progress: string;
  startedAt: string;
  endedAt: string | null;
  stages: DashboardStage[];
  entries: DashboardEntry[];
  documents: DashboardLink[];
  maps: DashboardLink[];
};

export type DashboardData = {
  project: string;
  generatedAt: string;
  engine: string;
  counts: Record<WorkPhase, number>;
  works: DashboardWork[];
};

type Timing = {
  entered: boolean;
  durationMs: number;
  ongoing: boolean;
  failedReports: number;
  failedChecks: string[];
};

// 사건을 순서대로 따라가며 단계마다 머문 시간과 실패한 보고를 센다.
function timingsOf(
  events: WorkEvent[],
  stages: string[],
  now: number,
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
  const approvalChecks = builtinCheckIds("approval");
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
      const failed = event.checks
        .filter((check) => !check.passed && !approvalChecks.has(check.id))
        .map((check) => check.id);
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

function entriesOf(
  events: WorkEvent[],
  title: (stage: string) => string,
): DashboardEntry[] {
  return events.flatMap((event): DashboardEntry[] => {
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
      return [
        { ...base, stage: title(event.target), label, text: event.reason },
      ];
    }
    if (event.type === "work-cancelled") {
      return [{ ...base, label: "그만둠", text: event.reason }];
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
  });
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
  index: number,
  context: {
    now: number;
    titles: Map<string, string>;
    maps: ReturnType<typeof listEntrances>;
  },
): DashboardWork {
  const { now, titles, maps } = context;
  const title = (stage: string) => titles.get(stage) ?? stage;
  const ids = state.stages.map((stage) => stage.id);
  const timings = timingsOf(events, ids, now);
  const first = events[0];
  const phase = phaseOf(state);
  return {
    anchor: `work-${index + 1}`,
    id: state.id,
    title: state.title,
    engine: first?.type === "work-started" ? first.engine : "",
    phase,
    phaseLabel: PHASE_LABELS[phase],
    progress: progressOf(state, titles),
    startedAt: state.startedAt,
    endedAt: endedAt(state),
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
    entries: entriesOf(events, title),
    documents: documentLinks(root, state.id),
    // 기능 지도의 "바꾼 작업"에 이 작업 ID가 있는 지도다. 기능 지도 검사가 이 작업이 바꾼 지도에 ID를 쓰게 한다.
    maps: maps
      .filter((map) => map.works.includes(state.id))
      .map((map) => ({ name: map.name, href: linkTo(map.path) })),
  };
}

export function dashboardData(root: string, now = new Date()): DashboardData {
  const titles = stageTitles();
  const maps = listEntrances(root);
  const records = listWorks(root).map((id) => readWorkEvents(root, id));
  const eventsOf = new Map(
    records.map((record) => [record.state.id, record.events]),
  );
  const ordered = orderForPeople(records.map((record) => record.state));
  const context = { now: now.getTime(), titles, maps };
  return {
    project: basename(root),
    generatedAt: now.toISOString(),
    engine: VERSION,
    counts: countPhases(ordered),
    works: ordered.map((state, index) =>
      describeWork(root, state, eventsOf.get(state.id) ?? [], index, context),
    ),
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

// 기록 폴더나 local 폴더가 심볼릭 링크면 거부한다. 링크를 따라가면 저장소 밖의 파일에 쓰게 된다.
// 파일은 같은 폴더의 임시 파일에 쓰고 이름을 바꾼다. dashboard.html이 링크여도 링크를 따라가지 않고 링크를 바꾼다.
function writeDashboardFile(root: string, html: string): string {
  for (const dir of [RECORD_DIR, `${RECORD_DIR}/local`]) {
    const path = join(root, dir);
    let link = false;
    try {
      link = lstatSync(path).isSymbolicLink();
    } catch {
      link = false;
    }
    if (link) {
      throw new EngineError(
        "dashboard-unsafe-path",
        `${dir} 폴더가 심볼릭 링크라서 대시보드를 쓰지 않았다.`,
        `${dir} 링크를 지우고 일반 폴더로 다시 만든 뒤 b58 dashboard를 다시 실행한다.`,
      );
    }
  }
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
