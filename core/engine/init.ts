import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import {
  addPlaywrightCommand,
  APP_CLI_DIR,
  APP_SCRIPT,
  appScript,
  dependsOn,
  describeAppCli,
  isWebProject,
  PACKAGE_FILE,
  readPackage,
} from "./app-cli.ts";
import { AGENT_APP_DIR, HARNESS_DIR } from "./definitions.ts";
import { EngineError, isRecord } from "./errors.ts";
import { ensureLocalDir } from "./local.ts";
import { rootForNewRecord } from "./record.ts";

const CLAUDE_SOURCE = join(HARNESS_DIR, "claude");
const CLAUDE_TARGET = ".claude";
const COPIED_FOLDERS = ["skills", "agents"];
const SETTINGS_FILE = join(CLAUDE_TARGET, "settings.json");
const OWN_HOOK = /^b58 hook /i;
const START = "새 Claude Code 세션에서 /b58 <할 일>을 입력한다.";
// 검증 CLI는 브라우저 프로필, 스크린숏, 세션 기록을 이 폴더에 둔다.
const APP_STATE = ".agent-app/";
const IGNORES_APP_STATE = /^\/?\.agent-app\/?$/;
const GITIGNORE = ".gitignore";
// 검증 CLI의 기본 주소는 Vite의 개발 서버(5173)다. Next.js의 개발 서버는 3000번 포트를 쓴다.
const APP_CONFIG = "agent-app.config.json";
const NEXT_APP_URL = "http://localhost:3000";
const FIRST_INDENT = /^[ \t]+(?=")/m;

type FileStatus = "created" | "updated" | "unchanged";

type WrittenFile = { path: string; status: FileStatus };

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

function missingSources(dir: string, problem: string): EngineError {
  return new EngineError(
    "definition-invalid",
    `${dir}: ${problem}`,
    "엔진을 다시 설치한다.",
  );
}

function copyFiles(
  root: string,
  sourceDir: string,
  sources: string[],
  targetDir: string,
): WrittenFile[] {
  return sources.map((source) => {
    const path = join(targetDir, relative(sourceDir, source));
    const status = writeIfChanged(
      join(root, path),
      readFileSync(source, "utf8"),
    );
    return { path, status };
  });
}

// scripts.app이 이미 있으면 값이 달라도 바꾸지 않는다. 들여쓰기와 끝의 줄바꿈은 원래 파일을 따른다.
function addAppScript(
  root: string,
  data: Record<string, unknown>,
  text: string,
): FileStatus {
  if (appScript(data) !== undefined) return "unchanged";
  const scripts = isRecord(data.scripts) ? data.scripts : {};
  const updated = { ...data, scripts: { ...scripts, app: APP_SCRIPT } };
  const indent = FIRST_INDENT.exec(text)?.[0] ?? "";
  const ending = text.endsWith("\n") ? "\n" : "";
  return writeIfChanged(
    join(root, PACKAGE_FILE),
    `${JSON.stringify(updated, null, indent)}${ending}`,
  );
}

function ignoreAppState(root: string): FileStatus {
  const file = join(root, GITIGNORE);
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  if (lines.some((line) => IGNORES_APP_STATE.test(line))) return "unchanged";
  const separator = text === "" || text.endsWith("\n") ? "" : "\n";
  return writeIfChanged(file, `${text}${separator}${APP_STATE}\n`);
}

// 사용자가 고쳤을 수 있으므로 파일이 있으면 그대로 둔다.
function writeNextAppConfig(root: string): FileStatus {
  const file = join(root, APP_CONFIG);
  if (existsSync(file)) return "unchanged";
  const config = JSON.stringify({ appUrl: NEXT_APP_URL }, null, 2);
  return writeIfChanged(file, `${config}\n`);
}

function installAppCli(root: string, sources: string[]): WrittenFile[] {
  const found = readPackage(root);
  if (found.problem !== null || !isWebProject(found.data)) return [];
  const files = copyFiles(root, AGENT_APP_DIR, sources, APP_CLI_DIR);
  files.push({
    path: PACKAGE_FILE,
    status: addAppScript(root, found.data, found.text),
  });
  files.push({ path: GITIGNORE, status: ignoreAppState(root) });
  if (dependsOn(found.data, "next")) {
    files.push({ path: APP_CONFIG, status: writeNextAppConfig(root) });
  }
  return files;
}

export function init(base: string) {
  const root = rootForNewRecord(base);
  const sources = COPIED_FOLDERS.flatMap((folder) =>
    listFiles(join(CLAUDE_SOURCE, folder)),
  );
  if (sources.length === 0) {
    throw missingSources(CLAUDE_SOURCE, "연결부 파일이 없다.");
  }
  const appSources = listFiles(AGENT_APP_DIR);
  if (appSources.length === 0) {
    throw missingSources(AGENT_APP_DIR, "검증 CLI 파일이 없다.");
  }
  const settings = mergeSettings(root);
  const files = copyFiles(root, CLAUDE_SOURCE, sources, CLAUDE_TARGET);
  const appFiles = installAppCli(root, appSources);
  ensureLocalDir(root);
  const appCli = describeAppCli(root);
  const install =
    appCli.web && !appCli.playwright
      ? `검증 CLI가 쓰는 playwright가 없다. ${addPlaywrightCommand(root)}를 실행한다. 그 뒤에 `
      : "";
  return {
    root,
    harness: "claude",
    files: [...files, { path: SETTINGS_FILE, status: settings }, ...appFiles],
    appCli,
    next: `${install}${START}`,
  };
}
