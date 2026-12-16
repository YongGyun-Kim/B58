import { loadChecks, loadStages } from "./definitions.ts";
import type { StageStatus, WorkState } from "./record.ts";

// 사람이 보는 진행 상황이다. b58 status --text, 대시보드, start, next, report, cancel의 progress가 쓴다.

export type WorkPhase = "open" | "completed" | "cancelled";

// 대시보드는 엔진이 다시 연 지금 단계를 "다시 열림"으로 따로 보여 준다.
export type StageView = StageStatus | "reopened";

export const PHASE_LABELS: Record<WorkPhase, string> = {
  open: "열림",
  completed: "끝남",
  cancelled: "그만둠",
};

export const STAGE_LABELS: Record<StageView, string> = {
  completed: "완료",
  active: "지금",
  reopened: "다시 열림",
  skipped: "건너뜀",
  pending: "남음",
  cancelled: "그만둠",
};

// 단계 ID와 제목이다. 이 엔진에 정의가 없는 단계는 찾는 쪽에서 ID를 제목으로 쓴다.
export function stageTitles(): Map<string, string> {
  return new Map(
    loadStages(loadChecks()).map((stage) => [stage.id, stage.title]),
  );
}

export function phaseOf(state: WorkState): WorkPhase {
  if (state.cancelled !== null) return "cancelled";
  return state.current === null ? "completed" : "open";
}

// 끝난 작업은 끝난 시각, 그만둔 작업은 그만둔 시각이다. 열린 작업은 null이다.
export function endedAt(state: WorkState): string | null {
  return state.cancelled?.at ?? state.completedAt;
}

export function stageView(state: WorkState, stage: string): StageView {
  const status =
    state.stages.find((item) => item.id === stage)?.status ?? "pending";
  const reopened = state.reopened.some((item) => item.stage === stage);
  return status === "active" && reopened ? "reopened" : status;
}

// 진행 상황 한 줄이다. 단계 번호와 전체 수는 그 작업의 단계 목록으로 센다. 건너뛴 단계도 센다.
// 예: "개발 (3/5)", "끝남 (5/5)", "요구사항에서 그만둠 (1/4)"
export function progressOf(state: WorkState, titles = stageTitles()): string {
  const total = state.stages.length;
  const position = (stage: string) =>
    state.stages.findIndex((item) => item.id === stage) + 1;
  const title = (stage: string) => titles.get(stage) ?? stage;
  if (state.cancelled !== null) {
    const { stage } = state.cancelled;
    return `${title(stage)}에서 그만둠 (${position(stage)}/${total})`;
  }
  if (state.current === null) return `끝남 (${total}/${total})`;
  return `${title(state.current)} (${position(state.current)}/${total})`;
}

// 열린 작업을 먼저 둔다. 열린 작업은 최근에 시작한 것부터, 닫힌 작업은 최근에 닫힌 것부터 둔다.
// 시각은 모두 toISOString()의 UTC 문자열이라서 글자로 비교한다.
export function orderForPeople(states: WorkState[]): WorkState[] {
  const open = states
    .filter((state) => state.current !== null)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const closed = states
    .filter((state) => state.current === null)
    .sort((a, b) => (endedAt(b) ?? "").localeCompare(endedAt(a) ?? ""));
  return [...open, ...closed];
}

// 상태 표와 대시보드 보드의 단계 칸이다. 이 엔진의 단계 순서대로 둔다.
// 이 엔진에 정의가 없는 단계가 기록에 있으면 뒤에 붙인다.
export function stageColumns(
  states: WorkState[],
  titles: Map<string, string>,
): string[] {
  const columns = [...titles.keys()];
  for (const state of states) {
    for (const stage of state.stages) {
      if (!columns.includes(stage.id)) columns.push(stage.id);
    }
  }
  return columns;
}

export function countPhases(states: WorkState[]): Record<WorkPhase, number> {
  const counts = { open: 0, completed: 0, cancelled: 0 };
  for (const state of states) counts[phaseOf(state)] += 1;
  return counts;
}

// 한글과 한자는 고정폭 글꼴에서 두 칸을 차지한다. 표의 칸을 맞출 때 쓴다.
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{1f300}-\u{1faff}]/u;

function widthOf(text: string): number {
  let width = 0;
  for (const char of text) width += WIDE.test(char) ? 2 : 1;
  return width;
}

function pad(text: string, width: number): string {
  return text + " ".repeat(Math.max(0, width - widthOf(text)));
}

// 칸의 글은 모두 기록에서 온다. 단계 ID와 작업 ID도 기록의 글이므로 칸마다 제어 문자를 지운다.
function table(input: string[][]): string[] {
  const rows = input.map((row) => row.map(clean));
  const widths: number[] = [];
  for (const row of rows) {
    row.forEach((cell, index) => {
      widths[index] = Math.max(widths[index] ?? 0, widthOf(cell));
    });
  }
  return rows.map((row) =>
    row
      .map((cell, index) => pad(cell, widths[index] ?? 0))
      .join("  ")
      .trimEnd(),
  );
}

function two(value: number): string {
  return String(value).padStart(2, "0");
}

// 이 기기의 시간대로 "2026-12-14 13:37"처럼 쓴다.
export function localTime(iso: string | null): string {
  if (iso === null) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  return `${day} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

// 기록의 글(제목, 이유, ID)은 사용자의 입력이거나 저장소에 커밋된 파일에서 온다.
// 터미널 제어 문자, 줄바꿈, 글자의 방향을 바꾸는 문자가 화면을 바꾸지 않게 빈칸으로 바꾼다.
const CONTROL =
  /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g;

function clean(text: string): string {
  return text.replace(CONTROL, " ");
}

// b58 status --text의 출력이다. 색과 커서 제어 문자를 쓰지 않는다. 터미널이 아닌 곳에서도 그대로 읽힌다.
export function statusText(states: WorkState[]): string {
  const counts = countPhases(states);
  const head = `작업 ${states.length}개: 열림 ${counts.open}, 끝남 ${counts.completed}, 그만둠 ${counts.cancelled}`;
  if (states.length === 0) return `${head}\n\n아직 작업이 없어요.`;
  const titles = stageTitles();
  const columns = stageColumns(states, titles);
  const ordered = orderForPeople(states);
  const rows = table([
    ["작업", "진행", ...columns.map((id) => titles.get(id) ?? id)],
    ...ordered.map((state) => [
      clean(state.id),
      progressOf(state, titles),
      ...columns.map((id) =>
        state.stages.some((stage) => stage.id === id)
          ? STAGE_LABELS[stageView(state, id)]
          : "-",
      ),
    ]),
  ]);
  const [header = "", ...lines] = rows;
  const blocks = ordered.map((state, index) => {
    const end = state.cancelled === null ? "끝" : "그만둠";
    return [
      lines[index] ?? "",
      `  ${clean(state.title)}`,
      `  시작 ${localTime(state.startedAt)}, ${end} ${localTime(endedAt(state))}`,
      ...(state.cancelled === null
        ? []
        : [`  그만둔 이유: ${clean(state.cancelled.reason)}`]),
    ].join("\n");
  });
  return [head, "", header, ...blocks].join("\n");
}
