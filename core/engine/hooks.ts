import { join, relative, resolve, sep } from "node:path";
import { approvalStatus, VERIFIER_AGENT } from "./checks.ts";
import { recordAdvice, recordVerification } from "./commands.ts";
import { loadChecks, loadStages, stageHasBuiltin } from "./definitions.ts";
import { isRecord } from "./errors.ts";
import {
  CANCEL_REQUEST,
  clearGrant,
  isSessionId,
  readSession,
  writeGrant,
  writeSession,
} from "./local.ts";
import {
  findRoot,
  listOpenWorks,
  RECORD_DIR,
  WORK_ID,
  type CriterionResult,
  type CriterionVerdict,
  type Verdict,
  type WorkState,
} from "./record.ts";
import { approvalDocuments } from "./design.ts";
import { ADVISOR_AGENT, parseAdvice } from "./retry.ts";
import { EXECUTION_CHECK, summarizeSpec } from "./spec.ts";
import { isHostPrompt, transcriptOrigin } from "./turn.ts";

export const HOOK_NAMES = [
  "pre-tool-use",
  "stop",
  "subagent-stop",
  "user-prompt-submit",
] as const;

export type HookName = (typeof HOOK_NAMES)[number];

export type HookInput = Record<string, unknown>;

export type HookResult = { code: 0 | 2; stdout?: string; stderr?: string };

const ALLOW: HookResult = { code: 0 };
const FILE_TOOLS = ["Edit", "Write", "MultiEdit", "NotebookEdit"];
const PROGRESS_COMMANDS = ["start", "next", "report", "approve", "cancel"];
const ENGINE_COMMANDS = [
  ...PROGRESS_COMMANDS,
  "comments",
  "brief",
  "status",
  "dashboard",
  "update",
  "init",
  "hook",
];
const RECORD_MENTION = /(^|[^A-Za-z0-9_])\.b58(?![A-Za-z0-9_-])/i;
const ENGINE_WORD =
  /(?:^|[;&|(`\n])\s*(?:[A-Za-z_]\w*=\S*\s+)*["']?(?:[^\s;&|()'"`]*\/)?b58["']?(?=\s|$)/gi;
const COMMAND_END = /[;&|\n]/;
// 앞에 다른 낱말을 붙이거나 변수로 적은 호출은 ENGINE_WORD가 찾지 못한다. 규칙을 바꾸는 호출을 확인하는 곳은 이 훅뿐이라서 글자로도 찾는다.
const QUOTING = /["'\\]/g;
const ENGINE_MENTION = /b58/i;
const RULE_MENTION =
  /(?:^|\s)comments\s+(?:--\w+[\s=]+\S+\s+)?(?:off|new|all|\$|`)|\bxargs\s[^;&|\n]*b58\s+comments(?=\s|$)/gi;
const REPORT_MENTION = /(?:^|\s)(?:report|start)(?=[\s;&|)]|$)/;
const FINISHED_TASK =
  /^(completed|failed|killed|stopped|cancell?ed|done|error)/i;
const NOT_WAITED_TASK_TYPES = ["shell"];
const VERDICT_LINE = /^판정\s*[:：]\s*(통과|문제\s*있음)\s*\.?$/;
// 끝의 마침표와 공백은 작업 ID로 읽지 않는다. 백틱은 DECORATION이 먼저 지운다.
const WORK_LINE = /^작업\s*[:：]\s*(\S+?)[\s.。]*$/;
const CRITERION_LINE =
  /^([A-Z]+\d+(?:\.\d+)*)\s*[:：]\s*(통과|실패|확인\s*못\s*함)(?=$|[\s.,。:：-])\s*[.,。:：-]?\s*(.*)$/;
const OUT_OF_SCOPE_TITLE = /^[\s>#]*범위\s*밖\s*변경\s*[:：]?\s*$/;
const PROBLEMS_TITLE = /^[\s>#]*문제\s*[:：]?\s*$/;
// 문제 구역은 다음 구역의 제목에서 끝난다. "#"로 시작하는 다른 제목에서도 끝난다.
const SECTION_TITLES = [
  OUT_OF_SCOPE_TITLE,
  /^[\s>#]*참고\s*[:：]?\s*$/,
  /^[\s>#]*기준\s*[:：]?\s*$/,
  /^\s*#/,
];
const INDENTED = /^\s/;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/;
const ITEM_DECORATION = /\*\*|`/g;
const WORK_OPTION = "--work";
const DECORATION = /[*`_]/g;
const LINE_PREFIX = /^[\s>#-]+/;
const EMPTY_ITEM = /^없음\.?$/;
const RESULTS: Record<string, CriterionResult> = {
  통과: "pass",
  실패: "fail",
  "확인 못 함": "unverified",
};

const DENY_RECORD_FILE = `${RECORD_DIR} 폴더의 파일은 엔진만 쓴다. 이 호출을 거부했다. 검사 명령을 바꿔야 하면 사용자에게 요청한다. 작업을 이어서 하려면 b58 next를 실행한다.`;
const DENY_VERIFIER_FILE =
  "검증 에이전트는 프로젝트의 파일을 만들거나 고치지 않는다. 이 호출을 거부했다. 확인에 쓸 임시 파일은 프로젝트 밖의 임시 폴더에 만든다.";
const DENY_ADVISOR_FILE =
  "판단 에이전트는 프로젝트의 파일을 만들거나 고치지 않는다. 이 호출을 거부했다. 확인에 쓸 임시 파일은 프로젝트 밖의 임시 폴더에 만든다.";
const DENY_RECORD_SHELL = `${RECORD_DIR}이 들어 있는 셸 명령을 거부했다. 기록을 읽을 때는 Read 도구나 b58 status를 쓴다.`;
const DENY_HOOK_COMMAND =
  "b58 hook 명령은 하네스가 실행한다. 이 호출을 거부했다. 작업을 이어서 하려면 b58 next를 실행한다.";
const DENY_DELEGATED_PROGRESS =
  "b58 start, next, report, approve, cancel은 메인 세션이 실행한다. 이 호출을 거부했다. 맡은 일의 결과를 정리해서 돌려준다.";
const DENY_APPROVAL =
  "b58 approve 호출을 거부했다. 승인은 사용자가 승인 요청 뒤에 직접 입력한 턴에서만 기록한다. 이 턴은 그런 턴이 아니다. 문서를 사용자에게 보여 주고 승인을 요청한 뒤 멈춘다.";
const DENY_HOST_TURN =
  "b58 approve 호출을 거부했다. Claude Code의 대화 기록에 이 턴을 사람이 시작하지 않았다고 적혀 있다. 문서를 사용자에게 보여 주고 승인을 요청한 뒤 멈춘다.";
const DENY_CANCEL =
  "b58 cancel 호출을 거부했다. 작업을 그만두는 것은 이 작업을 시작한 뒤에 사용자가 직접 입력한 턴에서만 기록한다. 이 턴은 그런 턴이 아니다. 그만둘지 사용자에게 묻고 멈춘다.";
const DENY_CANCEL_HOST_TURN =
  "b58 cancel 호출을 거부했다. Claude Code의 대화 기록에 이 턴을 사람이 시작하지 않았다고 적혀 있다. 그만둘지 사용자에게 묻고 멈춘다.";
const DENY_REPORT_BEFORE_ADVICE = `b58 report 호출을 거부했다. 같은 검사가 거듭 실패해서 판단 에이전트의 판단을 기다린다. 더 고치지 말고 ${ADVISOR_AGENT} 에이전트에게 작업 ID와 지금까지 해 본 시도만 넘긴다. 이미 넘겼으면 b58 next를 실행해서 판단을 읽는다.`;
const DENY_REPORT_BEFORE_ANSWER =
  "b58 report 호출을 거부했다. 작업이 멈춤 상태이고, 멈춘 뒤에 사용자가 직접 입력한 턴이 아니다. b58 next의 retry에 있는 막힌 검사와 원인을 사용자에게 보고하고 멈춘다.";

const DENY_DELEGATED_COMMENTS =
  "b58 comments는 메인 세션이 실행한다. 이 호출을 거부했다. 맡은 일의 결과를 정리해서 돌려준다.";
const DENY_COMMENTS =
  "b58 comments 호출을 거부했다. 주석 규칙은 마지막 b58 report 뒤에 사용자가 직접 입력한 턴에서만 바꾼다. 이 턴은 그런 턴이 아니다. 주석 검사가 실패했으면 규칙을 바꾸지 않고 주석을 지운다. 규칙을 바꿔야 하면 사용자에게 묻고 멈춘다.";
const RULE_MENTION_NOTE =
  "셸 명령의 글자에 이 명령이 들어 있으면 실행하지 않는 명령도 거부한다. 글을 찾을 때는 Grep이나 Read 도구를 쓴다.";

function deny(reason: string): HookResult {
  return { code: 2, stderr: reason };
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function rootOf(input: HookInput): { cwd: string; root: string } | null {
  const cwd = text(input.cwd) ?? process.cwd();
  const root = findRoot(cwd);
  return root === null ? null : { cwd, root };
}

// 경로를 글자로만 비교한다. 상대 경로는 cwd에서 풀고 ".."을 정리한다. 심볼릭 링크는 따라가지 않는다.
// 대소문자를 가리지 않는 파일 시스템을 생각해서 소문자로 비교한다.
// macOS는 한글 경로를 NFD로 돌려주기도 한다. 양쪽을 NFC로 맞춘 뒤 비교한다.
function isInside(folder: string, cwd: string, target: string): boolean {
  const same = (path: string) => path.normalize("NFC").toLowerCase();
  const path = relative(same(folder), same(resolve(cwd, target)));
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`));
}

export type EngineCall = { name: string; work: string | null };

function namedWork(name: string, words: string[]): string | null {
  const inline = words.find((word) => word.startsWith(`${WORK_OPTION}=`));
  const option = words.indexOf(WORK_OPTION);
  const value =
    name === "start"
      ? words[words.indexOf(name) + 1]
      : (inline?.slice(WORK_OPTION.length + 1) ??
        (option === -1 ? undefined : words[option + 1]));
  return value !== undefined && WORK_ID.test(value) ? value : null;
}

type LocatedCall = EngineCall & { start: number; end: number };

function locateCalls(command: string): LocatedCall[] {
  const calls: LocatedCall[] = [];
  for (const match of command.matchAll(ENGINE_WORD)) {
    const from = match.index + match[0].length;
    const [segment = ""] = command.slice(from).split(COMMAND_END);
    const words = segment.split(/\s+/).map((word) => word.replace(/["']/g, ""));
    const name = words.find((word) => ENGINE_COMMANDS.includes(word));
    if (name === undefined) continue;
    const end = from + segment.length;
    calls.push({ name, work: namedWork(name, words), start: match.index, end });
  }
  return calls;
}

export function engineCalls(command: string): EngineCall[] {
  return locateCalls(command).map(({ name, work }) => ({ name, work }));
}

// 주석 규칙을 바꾸는 호출이 있는지 본다. chained는 같은 명령에서 보고나 시작 뒤에 이어 쓴 것이다. 그 보고의 결과를 이 훅이 볼 수 없다.
// 알아본 호출의 인자는 빼고 찾는다. 작업의 제목에 든 글을 호출로 읽지 않는다.
export function findRuleChange(
  command: string,
): { chained: boolean; mentioned: boolean } | null {
  const calls = locateCalls(command);
  const rest = calls.reduce(
    (left, { start, end }) =>
      left.slice(0, start) + " ".repeat(end - start) + left.slice(end),
    command.replace(QUOTING, " "),
  );
  const hidden = ENGINE_MENTION.test(rest);
  const mentions = hidden
    ? [...rest.matchAll(RULE_MENTION)].map((match) => match.index)
    : [];
  const direct = calls
    .filter((call) => call.name === "comments")
    .map((call) => call.start);
  if (mentions.length + direct.length === 0) return null;
  const last = Math.max(...mentions, ...direct);
  const chained =
    calls.some(
      ({ name, start }) =>
        start < last && (name === "report" || name === "start"),
    ) ||
    (hidden && REPORT_MENTION.test(rest.slice(0, last)));
  return { chained, mentioned: direct.length === 0 };
}

function touchedWorks(root: string, calls: EngineCall[]): string[] {
  const named = calls.flatMap((call) => call.work ?? []);
  if (named.length > 0 || calls.some((call) => call.name === "start")) {
    return named;
  }
  const open = listOpenWorks(root);
  const [only, ...others] = open;
  return only !== undefined && others.length === 0 ? [only.state.id] : [];
}

function rememberSession(root: string, session: string, works: string[]): void {
  const known = readSession(root, session);
  const firstSeenAt = known?.firstSeenAt ?? new Date().toISOString();
  const merged = [...new Set([...(known?.works ?? []), ...works])].sort();
  if (known !== null && merged.length === known.works.length) return;
  const blockedAt = known?.blockedAt ?? null;
  const prompts = known?.prompts ?? [];
  writeSession(root, {
    session,
    firstSeenAt,
    works: merged,
    blockedAt,
    prompts,
  });
}

// 호출이 가리키는 열린 작업이다. 작업을 지정하지 않았으면 열린 작업이 하나일 때만 그 작업이다.
function targetOf(root: string, call: EngineCall): WorkState | undefined {
  const open = listOpenWorks(root).map((item) => item.state);
  const [only, ...others] = open;
  return call.work === null
    ? others.length === 0
      ? only
      : undefined
    : open.find((state) => state.id === call.work);
}

// 이 턴이 after의 사건보다 뒤에 사용자가 직접 입력한 턴인지 확인한다. 맞으면 확인 기록을 쓰고 null을, 아니면 거부할 이유를 돌려준다.
function confirmTurn(
  root: string,
  input: HookInput,
  work: string,
  after: { seq: number; at: string },
  refusals: { untyped: string; host: string },
): string | null {
  clearGrant(root, work);
  const session = input.session_id;
  const prompt = text(input.prompt_id);
  if (!isSessionId(session) || prompt === null) return refusals.untyped;
  const typed = readSession(root, session)?.prompts.find(
    (item) => item.id === prompt,
  );
  if (typed === undefined || typed.at <= after.at) return refusals.untyped;
  const origin = transcriptOrigin(input.transcript_path, prompt);
  if (origin === "host") return refusals.host;
  writeGrant(root, {
    work,
    request: after.seq,
    session,
    prompt,
    origin,
    at: new Date().toISOString(),
  });
  return null;
}

function confirmApproval(
  root: string,
  input: HookInput,
  call: EngineCall,
): string | null {
  const target = targetOf(root, call);
  const request = target?.approvalRequest ?? null;
  if (target === undefined || request === null) return null;
  return confirmTurn(root, input, target.id, request, {
    untyped: DENY_APPROVAL,
    host: DENY_HOST_TURN,
  });
}

// 작업을 시작한 뒤에 사용자가 입력한 턴이어야 한다. 작업을 시작한 턴의 입력은 시작보다 먼저 들어왔으므로 거부한다.
function confirmCancel(
  root: string,
  input: HookInput,
  call: EngineCall,
): string | null {
  const target = targetOf(root, call);
  if (target === undefined) return null;
  const started = { seq: CANCEL_REQUEST, at: target.startedAt };
  return confirmTurn(root, input, target.id, started, {
    untyped: DENY_CANCEL,
    host: DENY_CANCEL_HOST_TURN,
  });
}

// 판단 대기와 멈춤에서는 그 상태가 된 뒤에 사용자가 입력한 턴이어야 한다. 다른 상태의 보고는 확인하지 않는다.
function confirmReport(
  root: string,
  input: HookInput,
  call: EngineCall,
): string | null {
  const target = targetOf(root, call);
  const since = target?.retry.since ?? null;
  if (target === undefined || since === null) return null;
  const refusal =
    target.retry.status === "needs-user"
      ? DENY_REPORT_BEFORE_ANSWER
      : DENY_REPORT_BEFORE_ADVICE;
  return confirmTurn(root, input, target.id, since, {
    untyped: refusal,
    host: refusal,
  });
}

// 주석 검사가 실패했을 때 에이전트가 규칙을 끄고 지나가지 못하게 한다.
// 이 세션이 진행하던 열린 작업이 있으면 마지막 보고나 작업의 시작보다 뒤에 사용자가 입력한 턴이어야 한다.
function refuseComments(root: string, input: HookInput): string | null {
  const session = input.session_id;
  const prompt = text(input.prompt_id);
  if (!isSessionId(session) || prompt === null) return DENY_COMMENTS;
  const known = readSession(root, session);
  const typed = known?.prompts.find((item) => item.id === prompt);
  if (known === null || typed === undefined) return DENY_COMMENTS;
  const late = listOpenWorks(root).some(
    ({ state }) =>
      known.works.includes(state.id) &&
      typed.at <= (state.lastReport?.at ?? state.startedAt),
  );
  const host = transcriptOrigin(input.transcript_path, prompt) === "host";
  return late || host ? DENY_COMMENTS : null;
}

function preToolUse(input: HookInput): HookResult {
  const place = rootOf(input);
  if (place === null) return ALLOW;
  const tool = text(input.tool_name);
  const toolInput = isRecord(input.tool_input) ? input.tool_input : {};
  if (tool !== null && FILE_TOOLS.includes(tool)) {
    const target = text(toolInput.file_path) ?? text(toolInput.notebook_path);
    if (target === null) return ALLOW;
    // 검증 에이전트와 판단 에이전트는 확인에 쓸 임시 파일만 쓴다. 프로젝트 안에는 쓰지 못한다.
    if (isInside(place.root, place.cwd, target)) {
      if (input.agent_type === VERIFIER_AGENT) return deny(DENY_VERIFIER_FILE);
      if (input.agent_type === ADVISOR_AGENT) return deny(DENY_ADVISOR_FILE);
    }
    const record = join(place.root, RECORD_DIR);
    return isInside(record, place.cwd, target) ? deny(DENY_RECORD_FILE) : ALLOW;
  }
  const command = tool === "Bash" ? text(toolInput.command) : null;
  if (command === null) return ALLOW;
  const calls = engineCalls(command);
  const progress = calls.filter((call) =>
    PROGRESS_COMMANDS.includes(call.name),
  );
  const delegated = text(input.agent_id) !== null;
  if (calls.some((call) => call.name === "hook")) {
    return deny(DENY_HOOK_COMMAND);
  }
  if (delegated && progress.length > 0) return deny(DENY_DELEGATED_PROGRESS);
  const change = findRuleChange(command);
  const note = change?.mentioned === true ? ` ${RULE_MENTION_NOTE}` : "";
  if (delegated && change !== null) return deny(DENY_DELEGATED_COMMENTS + note);
  if (RECORD_MENTION.test(command)) return deny(DENY_RECORD_SHELL);
  if (change !== null) {
    const refusal = change.chained
      ? DENY_COMMENTS
      : refuseComments(place.root, input);
    if (refusal !== null) return deny(refusal + note);
  }
  for (const call of calls.filter((item) => item.name === "approve")) {
    const refusal = confirmApproval(place.root, input, call);
    if (refusal !== null) return deny(refusal);
  }
  for (const call of calls.filter((item) => item.name === "cancel")) {
    const refusal = confirmCancel(place.root, input, call);
    if (refusal !== null) return deny(refusal);
  }
  for (const call of calls.filter((item) => item.name === "report")) {
    const refusal = confirmReport(place.root, input, call);
    if (refusal !== null) return deny(refusal);
  }
  const session = input.session_id;
  if (progress.length > 0 && isSessionId(session)) {
    rememberSession(place.root, session, touchedWorks(place.root, progress));
  }
  return ALLOW;
}

function isWaitedTask(task: unknown): boolean {
  if (!isRecord(task)) return false;
  const type = text(task.type) ?? "";
  const status = text(task.status) ?? "";
  return !NOT_WAITED_TASK_TYPES.includes(type) && !FINISHED_TASK.test(status);
}

function stopReason(open: WorkState[]): string {
  const tail =
    "사용자의 답이 필요하면 무엇이 필요한지 말하고 멈춘다. 맡긴 일을 기다리는 중이면 그렇게 말하고 멈춘다.";
  const [only, ...others] = open;
  if (only !== undefined && others.length === 0) {
    const stages = loadStages(loadChecks());
    const title = stages.find((stage) => stage.id === only.current)?.title;
    return `작업 ${only.id}의 ${title ?? only.current} 단계가 끝나지 않았다. 이어서 하려면 b58 next를 실행한다. ${tail}`;
  }
  const ids = open.map((work) => work.id).join(", ");
  return `열린 작업이 ${open.length}개 있다: ${ids}. b58 status로 확인하고 이어서 한다. ${tail}`;
}

function stop(input: HookInput): HookResult {
  const place = rootOf(input);
  const session = input.session_id;
  if (place === null || !isSessionId(session)) return ALLOW;
  if (text(input.agent_id) !== null) return ALLOW;
  const known = readSession(place.root, session);
  if (known === null) return ALLOW;
  const tasks = Array.isArray(input.background_tasks)
    ? input.background_tasks
    : [];
  if (tasks.some(isWaitedTask)) return ALLOW;
  const root = place.root;
  // 사용자의 승인을 기다리는 작업과 멈춤 상태인 작업 때문에는 막지 않는다. 승인받은 문서 그대로면 막는다.
  const waitsForApproval = (state: WorkState): boolean =>
    state.current !== null &&
    stageHasBuiltin(state.current, "approval") &&
    approvalStatus(state, approvalDocuments(root, state)) !== "approved";
  const open = listOpenWorks(root).filter(
    ({ state }) =>
      known.works.includes(state.id) &&
      state.current !== null &&
      state.retry.status !== "needs-user" &&
      !waitsForApproval(state),
  );
  if (open.length === 0) return ALLOW;
  const progress = open
    .map(({ state, nextSeq }) => `${state.id}:${nextSeq - 1}`)
    .join(",");
  if (input.stop_hook_active === true && known.blockedAt === progress) {
    return ALLOW;
  }
  writeSession(place.root, { ...known, blockedAt: progress });
  const reason = stopReason(open.map((work) => work.state));
  return { code: 0, stdout: JSON.stringify({ decision: "block", reason }) };
}

export type ParsedVerdict = {
  verdict: Verdict;
  work: string | null;
  criteria: CriterionVerdict[];
  missing: string[];
  duplicated: string[];
  outOfScope: string[];
  problems: string[];
};

function readOutOfScope(raw: string[]): string[] {
  const start = raw.findIndex((line) =>
    OUT_OF_SCOPE_TITLE.test(line.replace(ITEM_DECORATION, "")),
  );
  if (start === -1) return [];
  const items: string[] = [];
  for (const line of raw.slice(start + 1)) {
    if (line.trim() === "") continue;
    const item = LIST_ITEM.exec(line);
    if (item === null) break;
    const text = (item[1] ?? "").replace(ITEM_DECORATION, "").trim();
    if (text !== "" && !EMPTY_ITEM.test(text)) items.push(text);
  }
  return items;
}

// 들여 쓰지 않은 목록 항목 하나가 문제 하나다. 그 아래의 들여 쓴 줄(재현 순서 등)은 그 문제에 줄바꿈으로 잇는다.
// 항목이 아닌 줄은 건너뛴다. "없음"뿐이면 빈 목록이다.
function readProblems(raw: string[]): string[] {
  const clean = (line: string) => line.replace(ITEM_DECORATION, "").trim();
  const start = raw.findIndex((line) =>
    PROBLEMS_TITLE.test(line.replace(ITEM_DECORATION, "")),
  );
  if (start === -1) return [];
  const problems: string[][] = [];
  for (const line of raw.slice(start + 1)) {
    if (line.trim() === "") continue;
    const plain = line.replace(ITEM_DECORATION, "");
    if (SECTION_TITLES.some((title) => title.test(plain))) break;
    const item = LIST_ITEM.exec(line);
    const current = problems.at(-1);
    if (item !== null && !INDENTED.test(line)) {
      problems.push([clean(item[1] ?? "")]);
    } else if (INDENTED.test(line) && current !== undefined) {
      current.push(clean(line));
    }
  }
  return problems
    .map((lines) => lines.join("\n"))
    .filter((text) => text !== "" && !EMPTY_ITEM.test(text));
}

// expected는 판정 방법이 실행 확인인 기준의 ID다. 기준마다 줄이 정확히 하나 있어야 판정으로 친다.
export function parseVerdict(
  message: string,
  expected: string[] = [],
): ParsedVerdict {
  const raw = message.split("\n");
  const lines = raw.map((line) =>
    line.replace(DECORATION, "").replace(LINE_PREFIX, "").trim(),
  );
  const verdicts: Verdict[] = lines.flatMap((line) => {
    const match = VERDICT_LINE.exec(line);
    if (match === null) return [];
    return [match[1] === "통과" ? "pass" : "issues"];
  });
  const works = lines.flatMap((line) => WORK_LINE.exec(line)?.[1] ?? []);
  const written = lines.flatMap((line, index): CriterionVerdict[] => {
    const match = CRITERION_LINE.exec(line);
    if (match === null) return [];
    const word = (match[2] ?? "").replace(/\s+/g, " ");
    const result = RESULTS[word] ?? "unverified";
    // 근거에는 경로가 들어간다. 밑줄을 지우지 않은 줄에서 근거를 읽는다.
    const light = (raw[index] ?? "")
      .replace(ITEM_DECORATION, "")
      .replace(LINE_PREFIX, "")
      .trim();
    const note = CRITERION_LINE.exec(light)?.[3] ?? match[3] ?? "";
    return [{ id: match[1] ?? "", result, note: note.trim() }];
  });
  const linesOf = (id: string) => written.filter((item) => item.id === id);
  const missing = expected.filter((id) => linesOf(id).length === 0);
  const duplicated = expected.filter((id) => linesOf(id).length > 1);
  const criteria = expected.flatMap((id) => {
    const found = linesOf(id);
    return found.length === 1 ? found : [];
  });
  const [only, ...others] = verdicts;
  const single = only !== undefined && others.length === 0;
  let verdict: Verdict = single ? only : "incomplete";
  if (missing.length > 0 || duplicated.length > 0) verdict = "incomplete";
  if (verdict === "pass" && criteria.some((item) => item.result === "fail")) {
    verdict = "issues";
  }
  return {
    verdict,
    work: works[0] ?? null,
    criteria,
    missing,
    duplicated,
    outOfScope: readOutOfScope(raw),
    problems: readProblems(raw),
  };
}

// 판단 대기 상태인 작업에만 기록한다. 답에 작업 줄이 없으면 그런 작업이 하나일 때만 그 작업이다.
function advisorStop(input: HookInput): HookResult {
  const place = rootOf(input);
  if (place === null) return ALLOW;
  const message = text(input.last_assistant_message) ?? "";
  const { work, ...advice } = parseAdvice(message);
  const waiting = listOpenWorks(place.root)
    .map((item) => item.state)
    .filter((state) => state.retry.status === "needs-advice");
  const [only, ...others] = waiting;
  const target =
    work === null
      ? others.length === 0
        ? only
        : undefined
      : waiting.find((state) => state.id === work);
  if (target === undefined) return ALLOW;
  const agent = text(input.agent_id);
  recordAdvice(place.root, target.id, advice, agent, message);
  return ALLOW;
}

function subagentStop(input: HookInput): HookResult {
  if (input.agent_type === ADVISOR_AGENT) return advisorStop(input);
  if (input.agent_type !== VERIFIER_AGENT) return ALLOW;
  const place = rootOf(input);
  if (place === null) return ALLOW;
  const message = text(input.last_assistant_message) ?? "";
  const { work } = parseVerdict(message);
  const candidates = listOpenWorks(place.root)
    .map((item) => item.state)
    .filter(
      (state) =>
        state.current !== null &&
        stageHasBuiltin(state.current, "verification"),
    );
  const [only, ...others] = candidates;
  const target =
    work === null
      ? others.length === 0
        ? only
        : undefined
      : candidates.find((state) => state.id === work);
  if (target === undefined) return ALLOW;
  const expected = (summarizeSpec(place.root, target.id)?.criteria ?? [])
    .filter((criterion) => criterion.method === EXECUTION_CHECK)
    .map((criterion) => criterion.id);
  const parsed = parseVerdict(message, expected);
  const agent = text(input.agent_id);
  recordVerification(place.root, target.id, parsed, agent, message);
  return ALLOW;
}

function userPromptSubmit(input: HookInput): HookResult {
  const place = rootOf(input);
  const session = input.session_id;
  const prompt = text(input.prompt);
  const id = text(input.prompt_id);
  if (place === null || !isSessionId(session)) return ALLOW;
  if (prompt === null || id === null || isHostPrompt(prompt)) return ALLOW;
  if (text(input.agent_id) !== null) return ALLOW;
  // 승인(b58 approve), 그만두기(b58 cancel), 이어서 하기(b58 report), 주석 규칙 고르기(b58 comments)가 이 기록을 쓴다.
  // 주석 규칙은 열린 작업이 없을 때도 고르므로 열린 작업이 있는지 보지 않는다.
  const known = readSession(place.root, session);
  const at = new Date().toISOString();
  const prompts = (known?.prompts ?? []).filter((item) => item.id !== id);
  writeSession(place.root, {
    session,
    firstSeenAt: known?.firstSeenAt ?? at,
    works: known?.works ?? [],
    blockedAt: known?.blockedAt ?? null,
    prompts: [...prompts, { id, at }],
  });
  return ALLOW;
}

export function isHookName(value: unknown): value is HookName {
  return HOOK_NAMES.some((name) => name === value);
}

export function runHook(name: HookName, input: HookInput): HookResult {
  if (name === "pre-tool-use") return preToolUse(input);
  if (name === "stop") return stop(input);
  if (name === "user-prompt-submit") return userPromptSubmit(input);
  return subagentStop(input);
}
