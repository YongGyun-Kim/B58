import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { extname, join } from "node:path";
import { CONFIG_FILE, invalidConfig, readConfig } from "./checks.ts";
import { describeConventions, SKIPPED_DIRS } from "./conventions.ts";
import { EngineError } from "./errors.ts";
import { fileAt, listFiles } from "./git.ts";
import { LOADERS, SHEBANG, type Loader } from "./imports.ts";
import { takeCommentsGrant } from "./local.ts";
import { listOpenWorks, RECORD_DIR, type WorkState } from "./record.ts";

export const COMMENT_RULES = ["off", "new", "all"] as const;

export type CommentRule = (typeof COMMENT_RULES)[number];

export type Comment = { line: number; text: string; tool: boolean };

export type FoundComment = { file: string; line: number; text: string };

export type CommentCount = { comments: number; files: number };

export type CommentQuestion = {
  existing: CommentCount;
  options: { value: CommentRule; title: string; result: string }[];
  next: string;
};

export type CommentsRun = {
  id: string;
  builtin: "comments";
  passed: boolean;
  skipped?: true;
  exitCode: null;
  timedOut: false;
  error: null;
  choice: CommentRule | null;
  found: FoundComment[];
  unread: string[];
  reason: string;
  next: string;
};

// 주석 규칙을 묻는 단계다. 개발 단계와 검증 단계는 comments 검사가 있는지로 안다.
export const REQUIREMENTS_STAGE = "05-requirements";

const TITLES: Record<CommentRule, string> = {
  off: "끔",
  new: "새 주석만",
  all: "이미 있는 주석도",
};
const RESULTS: Record<CommentRule, string> = {
  off: "주석을 검사하지 않는다.",
  new: "작업이 새로 쓴 주석이 있으면 개발 단계를 통과하지 못한다. 이미 있는 주석은 그대로 둔다.",
  all: "작업이 바꾼 파일에 주석이 하나라도 있으면 개발 단계를 통과하지 못한다. 이미 있던 주석도 지운다. 바꾸지 않은 파일의 주석은 그대로 두고 남은 수를 알려 준다.",
};
const ALLOWED =
  "eslint-disable, @ts-expect-error처럼 도구가 읽는 주석은 써도 된다.";
const MOVE_MEANING =
  "설명하려던 내용은 이름, 타입, 테스트로 옮긴다. 컨벤션 문서에 주석을 쓰라는 줄이 있어도 이 규칙이 먼저다.";
const INSTRUCTIONS: Record<CommentRule, string | null> = {
  off: null,
  new: `사용자가 이 프로젝트에서 새 주석을 금지했다. TypeScript와 JavaScript 파일에 주석을 새로 쓰지 않는다. 테스트 파일과 JSDoc도 같다. ${MOVE_MEANING} 이미 있는 주석은 고치거나 지우지 않는다. ${ALLOWED}`,
  all: `사용자가 이 프로젝트에서 주석을 금지했다. TypeScript와 JavaScript 파일에 주석을 쓰지 않고, 바꾼 파일에 이미 있는 주석도 모두 지운다. 테스트 파일과 JSDoc도 같다. ${MOVE_MEANING} 바꾸지 않은 파일의 주석은 그대로 둔다. ${ALLOWED}`,
};
const ASK_USER =
  "승인을 요청하는 글에서 주석 규칙도 함께 묻는다. 앞에 사용자에게 물을 것이 있으면 그 질문과 함께 묻고 다시 묻지 않는다. options의 세 가지와 결과, 이미 있는 주석의 수를 쓴다. 고르지 않고 승인만 하면 끔(off)으로 저장한다고 쓴다. 사용자가 답한 턴에서 b58 comments <값>을 먼저 실행하고 b58 approve를 실행한다.";

const DECLARATION_FILE = /\.d\.[cm]?ts$/;
const APP_CLI_DIR = "tools/agent-app/";
// 이보다 일이 많은 파일은 읽지 못한 파일로 둔다. 묶어서 줄인 큰 파일 하나 때문에 검사가 끝나지 않는 일을 막는다.
const MAX_WORK = 100_000_000;
const TEXT_LIMIT = 80;

const MARKER = /\/[/*]/g;
// 문자열을 건너뛰며 주석으로 보이는 부분을 한 번에 찾는다. 틀릴 수 있어서 변환한 결과로 확인한다.
const GUESS =
  /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g;
const QUOTES = "\"'`";

const TOOL_COMMENTS = [
  /^@(?:license|preserve)\b/,
  /^# source(?:Mapping)?URL=/,
  /^\/\s*<reference\b/,
  /^@ts-(?:expect-error|ignore|nocheck|check)\b/,
  /^@jsx(?:Runtime|ImportSource|Frag)?\b/,
  /^eslint-(?:disable|enable|env)\b/,
  /^eslint\s+["']?[\w@/-]+["']?\s*:/,
  /^(?:globals?|exported)\s+[\w$]+(?:\s*:\s*\w+)?(?:\s*,\s*[\w$]+(?:\s*:\s*\w+)?)*$/,
  /^oxlint-(?:disable|enable)\b/,
  /^(?:biome-ignore|prettier-ignore|deno-lint-ignore)\b/,
  /^(?:tslint|cspell):/,
  /^(?:istanbul|c8|v8) ignore\b/,
  /^@(?:vitest|jest)-environment\b/,
  /^webpack[A-Z]\w*\s*:/,
  /^@vite-ignore\b/,
  /^turbopackIgnore\s*:/,
  /^[#@]__(?:PURE|NO_SIDE_EFFECTS)__/,
];
// TypeScript는 JavaScript 파일에서만 JSDoc의 형을 읽는다.
const TYPED_JSDOC =
  /@(?:type|typedef|satisfies|import|template)\b|@(?:param|returns?)\s*\{/;
const SCRIPT_FILE = /\.[cm]?jsx?$/;

type Span = { start: number; end: number };

const transpilers = new Map<Loader, Bun.Transpiler>();

// 변환하는 동안 프로젝트의 코드를 실행하지 않게 매크로를 끈다. 매크로를 쓰는 파일은 읽지 못한 파일이 된다.
function transpiler(loader: Loader): Bun.Transpiler {
  const known = transpilers.get(loader);
  if (known !== undefined) return known;
  const options: Bun.TranspilerOptions = { loader, minifyWhitespace: true };
  const created = new Bun.Transpiler(Object.assign(options, { macro: false }));
  transpilers.set(loader, created);
  return created;
}

function transform(loader: Loader, source: string): string | null {
  try {
    return transpiler(loader).transformSync(source);
  } catch {
    return null;
  }
}

function blank(text: string): string {
  return text.replace(/[^\r\n]/g, " ");
}

// 주석이면 내용에 따옴표가 있어도 결과가 같다. 문자열 안이면 문자열이 닫혀서 오류가 난다.
// 줄바꿈은 남긴다. 세미콜론을 쓰지 않은 코드는 줄바꿈이 없어지면 뜻이 바뀐다.
function quote(text: string): string {
  if (text.startsWith("//")) return `//${QUOTES}`;
  return `/*${QUOTES}${text.replace(/[^\r\n]/g, "")}*/`;
}

function replaceSpans(
  source: string,
  spans: Span[],
  change: (text: string) => string,
): string {
  let out = "";
  let from = 0;
  for (const { start, end } of spans) {
    out += source.slice(from, start) + change(source.slice(start, end));
    from = end;
  }
  return out + source.slice(from);
}

function spanAt(source: string, start: number): Span {
  if (source[start + 1] === "*") {
    const close = source.indexOf("*/", start + 2);
    return { start, end: close === -1 ? source.length : close + 2 };
  }
  const length = source.slice(start).search(/[\r\n]/);
  return { start, end: length === -1 ? source.length : start + length };
}

// 변환기가 결과에 남기는 주석(/*!와 //!)이다. 빼면 결과가 달라지므로 원래 결과와 비교하지 않는다.
function isKept(source: string, start: number): boolean {
  return source[start + 2] === "!";
}

// 문법을 읽지 못하면 null이다. 원래 코드에서 그 부분을 빼도 변환한 결과가 같으면 주석이다.
function commentSpans(loader: Loader, source: string): Span[] | null {
  let expected = transform(loader, source);
  if (expected === null) return null;
  // 공백으로 바꾼 결과와 따옴표로 바꾼 결과가 같으면 그 결과를, 다르면 null을 준다.
  const without = (text: string, spans: Span[]) => {
    const blanked = transform(loader, replaceSpans(text, spans, blank));
    if (blanked === null) return null;
    const quoted = transform(loader, replaceSpans(text, spans, quote));
    return blanked === quoted ? blanked : null;
  };
  const guessed = [...source.matchAll(GUESS)]
    .filter((match) => match[0].startsWith("/"))
    .map((match) => ({
      start: match.index,
      end: match.index + match[0].length,
    }))
    .filter(({ start }) => !isKept(source, start));
  const matched = guessed.length > 0 && without(source, guessed) === expected;
  const found = matched ? guessed : [];
  let rest = replaceSpans(source, found, blank);
  const left = rest.match(MARKER)?.length ?? 0;
  if (left * source.length > MAX_WORK) return null;
  let from = 0;
  while (true) {
    const at = rest.slice(from).search(/\/[/*]/);
    if (at === -1) break;
    const span = spanAt(rest, from + at);
    const result = without(rest, [span]);
    const kept = isKept(rest, span.start);
    if (result !== null && (kept || result === expected)) {
      found.push(span);
      expected = result;
      rest = replaceSpans(rest, [span], blank);
      from = span.end;
    } else {
      from = span.start + 1;
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

function isToolComment(path: string, raw: string): boolean {
  if (raw.startsWith("/*!")) return true;
  if (raw.startsWith("/**") && SCRIPT_FILE.test(path)) {
    if (TYPED_JSDOC.test(raw)) return true;
  }
  const body = raw.startsWith("//")
    ? raw.slice(2)
    : raw.slice(2, raw.endsWith("*/") ? -2 : undefined);
  const text = body.replace(/^[\s*]+/, "").trim();
  return TOOL_COMMENTS.some((pattern) => pattern.test(text));
}

// 파일에 있는 주석이다. 첫 줄의 #!는 주석으로 세지 않는다. 문법을 읽지 못하면 null이다.
export function findComments(path: string, source: string): Comment[] | null {
  const loader = LOADERS[extname(path)];
  if (loader === undefined) return null;
  const code = source.replace(SHEBANG, blank);
  const spans = commentSpans(loader, code);
  if (spans === null) return null;
  let line = 1;
  let from = 0;
  return spans.map(({ start, end }) => {
    line += code.slice(from, start).split("\n").length - 1;
    from = start;
    const text = code.slice(start, end);
    return { line, text, tool: isToolComment(path, text) };
  });
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function isTarget(path: string): boolean {
  return (
    extname(path) in LOADERS &&
    !DECLARATION_FILE.test(path) &&
    !path.startsWith(APP_CLI_DIR) &&
    !path.split("/").includes("node_modules")
  );
}

// git이 없는 프로젝트의 파일이다. 점으로 시작하는 폴더와 빌드 결과물의 폴더는 보지 않는다.
function walk(root: string, dir = ""): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
      if (!entry.isDirectory()) return entry.isFile() ? [path] : [];
      const skipped =
        entry.name.startsWith(".") || SKIPPED_DIRS.has(entry.name);
      return skipped ? [] : walk(root, path);
    },
  );
}

function targetFiles(root: string): string[] {
  return (listFiles(root) ?? walk(root)).filter(
    (path) => isTarget(path) && isFile(join(root, path)),
  );
}

// 프로젝트의 대상 파일에 있는 주석의 수다. 도구 주석과 읽지 못한 파일은 세지 않는다.
export function countComments(root: string): CommentCount {
  const counts = targetFiles(root).map((path) => {
    const source = readFileSync(join(root, path), "utf8");
    if (source.search(MARKER) === -1) return 0;
    const comments = findComments(path, source) ?? [];
    return comments.filter((comment) => !comment.tool).length;
  });
  return {
    comments: counts.reduce((sum, count) => sum + count, 0),
    files: counts.filter((count) => count > 0).length,
  };
}

function isCommentRule(value: unknown): value is CommentRule {
  return COMMENT_RULES.some((rule) => rule === value);
}

export function parseCommentRule(value: string | undefined): CommentRule {
  if (isCommentRule(value)) return value;
  const usage = COMMENT_RULES.map((rule) => `${rule}(${TITLES[rule]})`);
  throw new EngineError(
    "usage",
    value === undefined
      ? "주석 규칙의 값이 없다."
      : `주석 규칙에 없는 값이다: ${value}`,
    `b58 comments 뒤에 ${usage.join(", ")} 중 하나를 쓴다.`,
  );
}

// 프로젝트에서 고른 주석 규칙이다. 고른 적이 없으면 null이다.
export function readCommentRule(root: string): CommentRule | null {
  const value = readConfig(root)?.comments;
  if (value === undefined) return null;
  if (isCommentRule(value)) return value;
  throw invalidConfig(
    root,
    `comments가 ${COMMENT_RULES.join(", ")} 중 하나가 아니다.`,
  );
}

function isSymbolicLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

// 링크를 따라가면 저장소 밖의 파일을 고치게 되므로 쓰지 않는다. 다른 설정은 그대로 둔다.
export function writeCommentRule(root: string, rule: CommentRule): void {
  const linked = [RECORD_DIR, CONFIG_FILE].find((path) =>
    isSymbolicLink(join(root, path)),
  );
  if (linked !== undefined) {
    throw new EngineError(
      "config-unsafe-path",
      `${linked}이 심볼릭 링크라서 쓰지 않았다.`,
      `${linked} 링크를 지우고 일반 폴더나 파일로 다시 만든 뒤 명령을 다시 실행한다.`,
    );
  }
  const config = { ...readConfig(root), comments: rule };
  mkdirSync(join(root, RECORD_DIR), { recursive: true });
  writeFileSync(
    join(root, CONFIG_FILE),
    `${JSON.stringify(config, null, 2)}\n`,
  );
}

export function isTypedAfterReports(root: string, typedAt: string): boolean {
  return listOpenWorks(root).every(
    ({ state }) => (state.lastReport?.at ?? state.startedAt) < typedAt,
  );
}

export function setCommentRule(root: string, value: string | undefined) {
  const rule = parseCommentRule(value);
  const typedAt = takeCommentsGrant(root);
  if (typedAt === null || !isTypedAfterReports(root, typedAt)) {
    throw new EngineError(
      "comments-not-confirmed",
      "주석 규칙을 바꾸지 않았다. 사용자가 마지막 b58 report 뒤에 직접 입력했다는 기록이 없다. 이 기록은 Claude Code의 훅이 b58 comments 호출을 확인할 때 만든다.",
      `주석 검사가 실패했으면 규칙을 바꾸지 않고 주석을 지운다. 규칙을 바꿔야 하면 메인 세션이 사용자에게 묻고 멈춘다. 사용자가 이미 답한 턴이면 앞이나 사이에 다른 낱말을 붙이지 않고 b58 comments ${rule}만 다시 실행한다. 터미널에서 직접 실행했으면 Claude Code에 주석 규칙을 바꾸라고 말한다.`,
    );
  }
  const known = readConfig(root)?.comments;
  const previous = isCommentRule(known) ? known : null;
  writeCommentRule(root, rule);
  const existing = rule === "all" ? countComments(root) : null;
  return {
    comments: rule,
    previous,
    path: CONFIG_FILE,
    existing,
    next:
      existing !== null && existing.comments > 0
        ? `이미 있는 주석이 파일 ${existing.files}개에 ${existing.comments}개 있다. 작업이 바꾸는 파일의 주석만 그 작업에서 지운다. 한꺼번에 지우려면 별도 작업으로 시작한다. 사용자에게 이 사실을 알린다.`
        : `주석 규칙을 저장했다: ${TITLES[rule]}. ${RESULTS[rule]}`,
  };
}

// 제품 코드가 있는데 대상 파일이 하나도 없으면 묻지 않는다. 검사할 파일이 없다.
export function needsCommentRule(root: string, state: WorkState): boolean {
  if (readCommentRule(root) !== null) return false;
  return (
    describeConventions(root, state, false).empty ||
    targetFiles(root).length > 0
  );
}

export function askCommentRule(
  root: string,
  state: WorkState,
): CommentQuestion | null {
  if (!needsCommentRule(root, state)) return null;
  return {
    existing: countComments(root),
    options: COMMENT_RULES.map((value) => ({
      value,
      title: TITLES[value],
      result: RESULTS[value],
    })),
    next: ASK_USER,
  };
}

export function commentInstruction(rule: CommentRule | null): string | null {
  return rule === null ? null : INSTRUCTIONS[rule];
}

// 기호와 이어진 공백을 정리한 내용이다. 들여쓰기만 바뀐 주석을 같은 주석으로 본다.
function contentOf(comment: Comment): string {
  return comment.text
    .replace(/^\/[/*]+|\*+\/$/g, "")
    .replace(/^\s*\*+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

function take(pool: string[], content: string): boolean {
  const index = pool.indexOf(content);
  if (index === -1) return false;
  pool.splice(index, 1);
  return true;
}

type Inspected = { found: FoundComment[]; unread: string[] };

// 바꾼 대상 파일에서 막을 주석을 찾는다. new는 비교 기준에 있던 주석을 같은 파일에서 먼저 짝짓고, 남은 것을 다른 바꾼 파일에서 짝짓는다.
function inspect(
  root: string,
  rule: "new" | "all",
  changedFiles: string[],
  point: string,
): Inspected {
  const unread: string[] = [];
  const present: { file: string; comment: Comment }[] = [];
  const targets = changedFiles.filter(isTarget);
  for (const file of targets) {
    if (!isFile(join(root, file))) continue;
    const comments = findComments(file, readFileSync(join(root, file), "utf8"));
    if (comments === null) unread.push(file);
    for (const comment of comments ?? []) {
      if (!comment.tool) present.push({ file, comment });
    }
  }
  let blocked = present;
  if (rule === "new" && present.length > 0) {
    const pools = new Map<string, string[]>();
    for (const file of targets) {
      const before = fileAt(root, point, file);
      const comments = before === null ? [] : findComments(file, before);
      if (comments === null && !unread.includes(file)) unread.push(file);
      pools.set(file, (comments ?? []).map(contentOf));
    }
    const readable = present.filter(({ file }) => !unread.includes(file));
    const unmatched = readable.filter(
      ({ file, comment }) => !take(pools.get(file) ?? [], contentOf(comment)),
    );
    const others = [...pools.values()].flat();
    blocked = unmatched.filter(
      ({ comment }) => !take(others, contentOf(comment)),
    );
  }
  return {
    found: blocked.map(({ file, comment }) => ({
      file,
      line: comment.line,
      text: comment.text.replace(/\s+/g, " ").slice(0, TEXT_LIMIT),
    })),
    unread: unread.sort(),
  };
}

export function checkComments(
  root: string,
  id: string,
  changedFiles: string[] | null,
  point: string | null,
): CommentsRun {
  const choice = readCommentRule(root);
  const base = {
    id,
    builtin: "comments" as const,
    exitCode: null,
    timedOut: false as const,
    error: null,
    choice,
    found: [],
    unread: [],
    next: "",
  };
  if (choice === null) {
    return {
      ...base,
      passed: true,
      skipped: true,
      reason:
        "이 프로젝트에서 주석 규칙을 고르지 않아서 주석을 검사하지 않았다.",
    };
  }
  if (choice === "off") {
    return {
      ...base,
      passed: true,
      reason: `주석 규칙이 "${TITLES.off}"이라서 주석을 세지 않았다.`,
    };
  }
  if (changedFiles === null || point === null) {
    return {
      ...base,
      passed: true,
      skipped: true,
      reason:
        "이 작업에서 바뀐 파일을 알 수 없어서 주석을 검사하지 못했다. git 저장소가 아니거나 작업을 시작한 커밋을 모른다.",
    };
  }
  const { found, unread } = inspect(root, choice, changedFiles, point);
  const passed = found.length === 0;
  const kind = choice === "new" ? "새로 쓴 주석" : "바꾼 파일의 주석";
  const note =
    unread.length > 0
      ? ` 문법을 읽지 못해서 검사하지 않은 파일: ${unread.join(", ")}.`
      : "";
  return {
    ...base,
    passed,
    found,
    unread,
    reason: `${kind}을 ${passed ? "찾지 못했다" : `${found.length}개 찾았다`}.${note}`,
    next: passed
      ? ""
      : `found의 주석을 지운다. 파일과 줄 번호가 있다. ${MOVE_MEANING} ${ALLOWED} 주석 규칙은 사용자가 고른 것이므로 바꾸지 않는다.`,
  };
}

// 마지막 요약에 넣는 주석 규칙의 결과다. 남은 주석은 이미 있는 주석도 금지했을 때만 센다.
export function summarizeComments(
  root: string,
  changedFiles: string[] | null,
  point: string | null,
) {
  const { choice, unread } = checkComments(root, "", changedFiles, point);
  return {
    choice,
    remaining: choice === "all" ? countComments(root) : null,
    unread,
  };
}
