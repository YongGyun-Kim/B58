import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { HARNESS_DIR } from "./definitions.ts";
import { EngineError, isRecord } from "./errors.ts";
import { ensureLocalDir } from "./local.ts";
import { rootForNewRecord } from "./record.ts";

const CLAUDE_SOURCE = join(HARNESS_DIR, "claude");
const CLAUDE_TARGET = ".claude";
const COPIED_FOLDERS = ["skills", "agents"];
const SETTINGS_FILE = join(CLAUDE_TARGET, "settings.json");
const OWN_HOOK = /^b58 hook /i;

type FileStatus = "created" | "updated" | "unchanged";

type HookGroups = Record<string, unknown[]>;

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? listFiles(path) : [path];
    });
}

function writeIfChanged(file: string, content: string): FileStatus {
  const before = existsSync(file) ? readFileSync(file, "utf8") : null;
  if (before === content) return "unchanged";
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return before === null ? "created" : "updated";
}

function invalidSettings(file: string, problem: string): EngineError {
  return new EngineError(
    "settings-invalid",
    `${file}: ${problem}`,
    "파일을 고친 뒤 b58 init을 다시 실행한다. b58 init은 이 파일을 바꾸지 않았다.",
  );
}

function readJson(file: string, problem: (text: string) => EngineError) {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw problem("JSON으로 읽을 수 없다.");
  }
  if (!isRecord(data)) throw problem("객체가 아니다.");
  return data;
}

function isOwnHandler(handler: unknown): boolean {
  return (
    isRecord(handler) &&
    typeof handler.command === "string" &&
    OWN_HOOK.test(handler.command)
  );
}

function withoutOwnHandlers(file: string, groups: unknown): unknown[] {
  if (!Array.isArray(groups)) {
    throw invalidSettings(file, "hooks의 값이 배열이 아니다.");
  }
  return groups.flatMap((group) => {
    if (!isRecord(group) || !Array.isArray(group.hooks)) return [group];
    const hooks = group.hooks.filter((handler) => !isOwnHandler(handler));
    return hooks.length === 0 ? [] : [{ ...group, hooks }];
  });
}

function readFragment(): HookGroups {
  const file = join(CLAUDE_SOURCE, "hooks.json");
  const invalid = (problem: string) =>
    new EngineError(
      "definition-invalid",
      `${file}: ${problem}`,
      "엔진의 정의 파일을 고친다.",
    );
  const data = readJson(file, invalid);
  const groups: HookGroups = {};
  for (const [event, value] of Object.entries(data)) {
    if (!Array.isArray(value)) throw invalid(`${event}의 값이 배열이 아니다.`);
    groups[event] = value;
  }
  return groups;
}

function mergeSettings(root: string): FileStatus {
  const file = join(root, SETTINGS_FILE);
  const invalid = (problem: string) => invalidSettings(file, problem);
  const settings = existsSync(file) ? readJson(file, invalid) : {};
  const current = settings.hooks ?? {};
  if (!isRecord(current)) throw invalid("hooks가 객체가 아니다.");
  const merged: HookGroups = {};
  for (const [event, groups] of Object.entries(current)) {
    const kept = withoutOwnHandlers(file, groups);
    if (kept.length > 0) merged[event] = kept;
  }
  for (const [event, groups] of Object.entries(readFragment())) {
    merged[event] = [...(merged[event] ?? []), ...groups];
  }
  const content = JSON.stringify({ ...settings, hooks: merged }, null, 2);
  return writeIfChanged(file, `${content}\n`);
}

export function init(base: string) {
  const root = rootForNewRecord(base);
  const sources = COPIED_FOLDERS.flatMap((folder) =>
    listFiles(join(CLAUDE_SOURCE, folder)),
  );
  if (sources.length === 0) {
    throw new EngineError(
      "definition-invalid",
      `${CLAUDE_SOURCE}: 연결부 파일이 없다.`,
      "엔진을 다시 설치한다.",
    );
  }
  const settings = mergeSettings(root);
  const files = sources.map((source) => {
    const path = join(CLAUDE_TARGET, relative(CLAUDE_SOURCE, source));
    const status = writeIfChanged(
      join(root, path),
      readFileSync(source, "utf8"),
    );
    return { path, status };
  });
  ensureLocalDir(root);
  return {
    root,
    harness: "claude",
    files: [...files, { path: SETTINGS_FILE, status: settings }],
    next: "새 Claude Code 세션에서 /b58 <할 일>을 입력한다.",
  };
}
