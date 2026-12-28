import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, posix } from "node:path";
import { isTestFile, listTestFiles, packageManager } from "./checks.ts";
import { isRecord } from "./errors.ts";
import type { WorkState } from "./record.ts";
import {
  headingOf,
  isBlank,
  readLines,
  reportDuplicates,
  split,
  type Problem,
  type Report,
} from "./spec.ts";

export const CONVENTIONS_FILE = "docs/conventions.md";

const SECTIONS = ["스택", "폴더와 파일", "코드", "테스트"];
const RULE = "컨벤션";
const ITEM = /^-\s+(CV\d+)\.\s+(.+)$/;
const OTHER_ITEM = /^-\s+/;
const NESTED_LINE = /^\s{2,}\S/;
const EMPTY_MARK = /^(?:-\s+)?없음\.?$/;
const EVIDENCE = /근거\s*[:：]\s*(.*)$/;
const BACKTICK_PATH = /`([^`]+)`/g;
const ANSWER = "답";
// 빈 프로젝트인지 볼 때 쓰는 원본 파일의 확장자다. 기능 지도의 제품 코드보다 넓다. 다른 언어의 프로젝트를 빈 프로젝트로 보지 않으려는 것이다.
const SOURCE_FILE =
  /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte|astro|css|scss|sass|less|html|py|go|rs|java|kt|kts|swift|rb|php|cs|c|cc|cpp|h|hpp|m|dart|ex|exs|scala|lua)$/;
const DECLARATION_FILE = /\.d\.ts$/;
const CONFIG_FILE = /\.config\./;
export const SKIPPED_DIRS = new Set([
  "node_modules",
  "docs",
  "dist",
  "build",
  "out",
  "coverage",
  "target",
  "vendor",
  "__pycache__",
]);
const SKIPPED_PATHS = ["tools/agent-app"];
const LINT_FILES = [
  "eslint.config.js",
  "eslint.config.mjs",
  "eslint.config.cjs",
  "eslint.config.ts",
  "eslint.config.mts",
  ".eslintrc",
  ".eslintrc.js",
  ".eslintrc.cjs",
  ".eslintrc.json",
  ".eslintrc.yml",
  ".eslintrc.yaml",
  "biome.json",
  "biome.jsonc",
  ".oxlintrc.json",
  "tools/lint.mjs",
];
const FORMAT_FILES = [
  ".prettierrc",
  ".prettierrc.json",
  ".prettierrc.yml",
  ".prettierrc.yaml",
  ".prettierrc.json5",
  ".prettierrc.js",
  ".prettierrc.cjs",
  ".prettierrc.mjs",
  ".prettierrc.toml",
  "prettier.config.js",
  "prettier.config.cjs",
  "prettier.config.mjs",
  "prettier.config.ts",
  ".editorconfig",
  "biome.json",
  "biome.jsonc",
  "dprint.json",
];
const TSCONFIG_FILES = ["tsconfig.json", "jsconfig.json"];
const FOLDER_LIMIT = 40;
const TEST_EXAMPLE_LIMIT = 5;
const TEST_DIRS = new Set(["test", "tests", "__tests__", "e2e"]);
const LEGACY_REASON =
  "이 작업은 설계 단계가 없던 엔진으로 시작했다. 이 검사를 하지 않았다.";

export type ConventionsRun = {
  id: string;
  builtin: "conventions";
  passed: boolean;
  skipped?: true;
  exitCode: null;
  timedOut: false;
  error: null;
  path: string;
  exists: boolean;
  problems: Problem[];
  reason: string;
  next: string;
};

export type ConventionFacts = {
  packageJson: {
    path: string;
    name: string | null;
    type: string | null;
    packageManager: string;
    scripts: Record<string, string>;
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  } | null;
  tsconfig:
    | {
        path: string;
        extends: string | null;
        strict: boolean | null;
        jsx: string | null;
        module: string | null;
        moduleResolution: string | null;
        target: string | null;
        paths: string[];
      }
    | { path: string; unreadable: true }
    | null;
  lint: string[];
  format: string[];
  folders: { path: string; files: number }[];
  tests: {
    files: number;
    examples: string[];
    folders: string[];
    beside: number;
    suffixes: Record<string, number>;
  };
};

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function exists(file: string): boolean {
  try {
    statSync(file);
    return true;
  } catch {
    return false;
  }
}

function isSource(path: string): boolean {
  const name = path.split("/").at(-1) ?? "";
  return (
    SOURCE_FILE.test(name) &&
    !DECLARATION_FILE.test(name) &&
    !CONFIG_FILE.test(name) &&
    !isTestFile(path)
  );
}

// 원본 파일을 찾아 visit을 부른다. visit이 true를 돌려주면 멈춘다.
function walkSources(root: string, visit: (path: string) => boolean): void {
  const walk = (dir: string): boolean => {
    let entries;
    try {
      entries = readdirSync(join(root, dir), { withFileTypes: true });
    } catch {
      return false;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith(".")) continue;
      const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (SKIPPED_DIRS.has(entry.name) || SKIPPED_PATHS.includes(path)) {
          continue;
        }
        if (walk(path)) return true;
      } else if (entry.isFile() && isSource(path) && visit(path)) {
        return true;
      }
    }
    return false;
  };
  walk("");
}

// 제품 코드가 있는 프로젝트인지 본다. 테스트 파일, 형 선언, 설정 파일, 점으로 시작하는 폴더와 파일, docs/, 빌드 결과물은 세지 않는다.
export function hasProductCode(root: string): boolean {
  let found = false;
  walkSources(root, () => {
    found = true;
    return true;
  });
  return found;
}

function strings(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

// tsconfig.json은 주석과 끝의 쉼표를 허용한다. 문자열 밖의 주석과 끝의 쉼표를 지우고 JSON으로 읽는다.
export function parseJsonc(source: string): unknown {
  let out = "";
  let index = 0;
  while (index < source.length) {
    const char = source[index] ?? "";
    const next = source[index + 1] ?? "";
    if (char === '"') {
      let end = index + 1;
      while (end < source.length && source[end] !== '"') {
        end += source[end] === "\\" ? 2 : 1;
      }
      out += source.slice(index, end + 1);
      index = end + 1;
    } else if (char === "/" && next === "/") {
      while (index < source.length && source[index] !== "\n") index += 1;
    } else if (char === "/" && next === "*") {
      const end = source.indexOf("*/", index + 2);
      index = end === -1 ? source.length : end + 2;
    } else {
      out += char;
      index += 1;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

function readPackage(root: string): ConventionFacts["packageJson"] {
  const file = join(root, "package.json");
  if (!isFile(file)) return null;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    data = {};
  }
  const record = isRecord(data) ? data : {};
  return {
    path: "package.json",
    name: text(record.name),
    type: text(record.type),
    packageManager: packageManager(root),
    scripts: strings(record.scripts),
    dependencies: strings(record.dependencies),
    devDependencies: strings(record.devDependencies),
  };
}

function readTsconfig(root: string): ConventionFacts["tsconfig"] {
  const path = TSCONFIG_FILES.find((name) => isFile(join(root, name)));
  if (path === undefined) return null;
  let data: unknown;
  try {
    data = parseJsonc(readFileSync(join(root, path), "utf8"));
  } catch {
    return { path, unreadable: true };
  }
  const record = isRecord(data) ? data : {};
  const options = isRecord(record.compilerOptions)
    ? record.compilerOptions
    : {};
  return {
    path,
    extends: text(record.extends),
    strict: typeof options.strict === "boolean" ? options.strict : null,
    jsx: text(options.jsx),
    module: text(options.module),
    moduleResolution: text(options.moduleResolution),
    target: text(options.target),
    paths: isRecord(options.paths) ? Object.keys(options.paths) : [],
  };
}

function readFolders(root: string): { path: string; files: number }[] {
  const counts = new Map<string, number>();
  walkSources(root, (path) => {
    const parts = path.split("/").slice(0, -1);
    for (const depth of [1, 2]) {
      if (parts.length < depth) continue;
      const dir = parts.slice(0, depth).join("/");
      counts.set(dir, (counts.get(dir) ?? 0) + 1);
    }
    return false;
  });
  return [...counts]
    .map(([path, files]) => ({ path, files }))
    .sort((a, b) => a.path.localeCompare(b.path))
    .slice(0, FOLDER_LIMIT);
}

function readTests(root: string): ConventionFacts["tests"] {
  const files = listTestFiles(root);
  const folders = new Set<string>();
  let beside = 0;
  const suffixes: Record<string, number> = { ".test.": 0, ".spec.": 0 };
  for (const path of files) {
    const parts = path.split("/");
    const index = parts.slice(0, -1).findIndex((part) => TEST_DIRS.has(part));
    if (index === -1) beside += 1;
    else folders.add(parts.slice(0, index + 1).join("/"));
    const name = parts.at(-1) ?? "";
    for (const suffix of Object.keys(suffixes)) {
      if (name.includes(suffix)) suffixes[suffix] = (suffixes[suffix] ?? 0) + 1;
    }
  }
  return {
    files: files.length,
    examples: files.slice(0, TEST_EXAMPLE_LIMIT),
    folders: [...folders].sort(),
    beside,
    suffixes,
  };
}

// 컨벤션 문서를 쓸 때 에이전트가 먼저 볼 사실이다. 엔진이 파일에서 바로 읽을 수 있는 것만 뽑는다.
export function conventionFacts(root: string): ConventionFacts {
  return {
    packageJson: readPackage(root),
    tsconfig: readTsconfig(root),
    lint: LINT_FILES.filter((path) => isFile(join(root, path))),
    format: FORMAT_FILES.filter((path) => isFile(join(root, path))),
    folders: readFolders(root),
    tests: readTests(root),
  };
}

function isInside(path: string): boolean {
  return path !== ".." && !path.startsWith("../") && !isAbsolute(path);
}

// 컨벤션 문서를 읽고 문제와 ID를 돌려준다. 파일이 없으면 null이다.
export function readConventions(
  root: string,
): { ids: Set<string>; problems: Problem[] } | null {
  const file = join(root, CONVENTIONS_FILE);
  if (!isFile(file)) return null;
  const problems: Problem[] = [];
  const report: Report = (line, rule, message) => {
    problems.push({ file: CONVENTIONS_FILE, line, rule, message });
  };
  const { head, sections } = split(readLines(file), 2);
  if (!head.some((line) => headingOf(line)?.level === 1)) {
    report(1, RULE, '첫 줄에 "# 컨벤션"을 쓴다.');
  }
  const seen = new Set<string>();
  for (const section of sections) {
    if (!SECTIONS.includes(section.title)) {
      report(
        section.line,
        RULE,
        `정해진 구역이 아니다: "## ${section.title}". 내용을 ${SECTIONS.join(", ")} 중 맞는 구역으로 옮긴다.`,
      );
    } else if (seen.has(section.title)) {
      report(section.line, RULE, `구역이 두 번 나온다: "## ${section.title}".`);
    }
    seen.add(section.title);
  }
  for (const name of SECTIONS) {
    const section = sections.find((item) => item.title === name);
    if (section === undefined) {
      report(
        1,
        RULE,
        `"## ${name}" 구역이 없다. 구역은 ${SECTIONS.join(", ")}의 순서로 모두 쓴다. 정한 것이 없으면 "없음"을 쓴다.`,
      );
    } else if (isBlank(section.body)) {
      report(
        section.line,
        RULE,
        `"## ${name}" 구역이 비어 있다. 정한 것이 없으면 "없음"을 쓴다.`,
      );
    }
  }
  const order = sections
    .map((section) => section.title)
    .filter((title) => SECTIONS.includes(title));
  const expected = SECTIONS.filter((title) => order.includes(title));
  if ([...new Set(order)].some((title, index) => title !== expected[index])) {
    report(
      1,
      RULE,
      `구역의 순서가 다르다. ${SECTIONS.join(", ")}의 순서로 쓴다.`,
    );
  }
  const ids: { id: string; line: number }[] = [];
  for (const section of sections) {
    if (!SECTIONS.includes(section.title)) continue;
    for (const line of section.body) {
      const value = line.text.trim();
      if (value === "" || EMPTY_MARK.test(value) || NESTED_LINE.test(line.text))
        continue;
      const item = ITEM.exec(line.text);
      if (item === null) {
        report(
          line.number,
          RULE,
          `컨벤션의 줄은 "- CV1. <정한 것>. 근거: \`<파일 경로>\`" 형식으로 한 줄에 하나씩 쓴다${OTHER_ITEM.test(line.text) ? "" : '. 줄 맨 앞에 "- "를 쓴다'}.`,
        );
        continue;
      }
      const id = item[1] ?? "";
      ids.push({ id, line: line.number });
      const evidence = EVIDENCE.exec(item[2] ?? "");
      const value2 = (evidence?.[1] ?? "").trim();
      const paths = [...value2.matchAll(BACKTICK_PATH)].map((match) =>
        posix.normalize((match[1] ?? "").trim()),
      );
      if (evidence === null || (paths.length === 0 && value2 !== ANSWER)) {
        report(
          line.number,
          RULE,
          `${id}에 근거가 없다. 줄 끝에 "근거: \`<파일 경로>\`"를 쓴다. 여러 개면 쉼표로 나눈다. 사용자의 답으로 정했으면 "근거: ${ANSWER}"를 쓴다.`,
        );
        continue;
      }
      for (const path of paths) {
        if (!isInside(path) || !exists(join(root, path))) {
          report(
            line.number,
            RULE,
            `${id}의 근거 파일이 없다: ${path}. 프로젝트 안에 있는 파일이나 폴더의 경로로 고친다.`,
          );
        }
      }
    }
  }
  reportDuplicates(ids, report);
  problems.sort((a, b) => a.line - b.line);
  return { ids: new Set(ids.map((item) => item.id)), problems };
}

function startedWithCode(root: string, state: WorkState): boolean {
  return state.project?.productCode ?? hasProductCode(root);
}

// 컨벤션 문서가 있으면 형식과 근거 파일을 본다. 없으면 작업을 시작할 때 제품 코드가 있었는지로 정한다.
export function checkConventions(
  root: string,
  state: WorkState,
  id: string,
  designWork: boolean,
): ConventionsRun {
  const base = {
    id,
    builtin: "conventions" as const,
    exitCode: null,
    timedOut: false as const,
    error: null,
    path: CONVENTIONS_FILE,
  };
  if (!designWork) {
    return {
      ...base,
      passed: true,
      skipped: true,
      exists: existsSync(join(root, CONVENTIONS_FILE)),
      problems: [],
      reason: LEGACY_REASON,
      next: "",
    };
  }
  const read = readConventions(root);
  if (read === null) {
    if (!startedWithCode(root, state)) {
      return {
        ...base,
        passed: true,
        exists: false,
        problems: [],
        reason:
          "작업을 시작할 때 제품 코드가 없었다. 정해 둔 스택으로 시작한다. 컨벤션 문서는 제품 코드가 생긴 뒤의 작업에서 쓴다.",
        next: "",
      };
    }
    return {
      ...base,
      passed: false,
      exists: false,
      problems: [
        {
          file: CONVENTIONS_FILE,
          line: 1,
          rule: "파일",
          message:
            "컨벤션 문서가 없다. 작업을 시작할 때 제품 코드가 있었다. b58 next의 conventions.facts와 코드를 읽고 이 경로에 컨벤션 문서를 쓴다.",
        },
      ],
      reason: "제품 코드가 있는데 컨벤션 문서가 없다.",
      next: "b58 next의 conventions.facts와 기존 코드를 읽고 docs/conventions.md를 쓴다. 근거로 정하지 못한 것만 사용자에게 묻는다. 그 뒤에 b58 report를 다시 실행한다.",
    };
  }
  const passed = read.problems.length === 0;
  return {
    ...base,
    passed,
    exists: true,
    problems: read.problems,
    reason: passed
      ? "컨벤션 문서가 형식을 지키고 근거 파일이 모두 있다."
      : `컨벤션 문서에서 문제 ${read.problems.length}개를 찾았다.`,
    next: passed
      ? ""
      : "problems의 문제를 docs/conventions.md에서 고친다. 문제마다 줄 번호가 있다.",
  };
}

// b58 next가 주는 컨벤션 문서의 상태다. needed가 참이면 이 작업에서 컨벤션 문서를 쓴다.
export function describeConventions(
  root: string,
  state: WorkState,
  withFacts: boolean,
) {
  const present = isFile(join(root, CONVENTIONS_FILE));
  const code = startedWithCode(root, state);
  const needed = !present && code;
  return {
    path: CONVENTIONS_FILE,
    exists: present,
    needed,
    empty: !code,
    facts: needed && withFacts ? conventionFacts(root) : null,
  };
}
