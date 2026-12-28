import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { EngineError, isRecord, isStringArray } from "./errors.ts";

export const BUILTIN_CHECKS = [
  "verification",
  "spec-format",
  "approval",
  "criteria-tests",
  "feature-map",
  "conventions",
  "design-format",
  "declared-changes",
  "comments",
] as const;

export type BuiltinCheck = (typeof BUILTIN_CHECKS)[number];

export type DetectRule =
  { file: string; command: string[] } | { script: string };

export type CommandCheck = {
  id: string;
  title: string;
  command: string[] | null;
  detect: DetectRule[];
};

export type BuiltinCheckDefinition = {
  id: string;
  title: string;
  builtin: BuiltinCheck;
};

export type CheckDefinition = CommandCheck | BuiltinCheckDefinition;

export type StageDefinition = {
  id: string;
  title: string;
  checks: string[];
  instruction: string;
};

const EMBEDDED_IN_EXECUTABLE = existsSync(join(import.meta.dir, "stages"));
const CORE_DIR = EMBEDDED_IN_EXECUTABLE
  ? import.meta.dir
  : dirname(import.meta.dir);
const CHECKS_DIR = join(CORE_DIR, "checks");
const STAGES_DIR = join(CORE_DIR, "stages");
const FRONTMATTER = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/;

export const HARNESS_DIR = EMBEDDED_IN_EXECUTABLE
  ? join(import.meta.dir, "harness")
  : join(dirname(CORE_DIR), "harness");

// 가드레일 킷의 검증 CLI다. 릴리스 빌드는 폴더의 이름만 남기고 실행 파일에 넣는다.
export const AGENT_APP_DIR = EMBEDDED_IN_EXECUTABLE
  ? join(import.meta.dir, "agent-app")
  : join(CORE_DIR, "guardrails", "tools", "agent-app");

function invalid(file: string, problem: string): EngineError {
  return new EngineError(
    "definition-invalid",
    `${file}: ${problem}`,
    "엔진의 정의 파일을 고친다.",
  );
}

function listFiles(dir: string, extension: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(extension))
    .sort();
}

function isBuiltinCheck(value: unknown): value is BuiltinCheck {
  return BUILTIN_CHECKS.some((name) => name === value);
}

function isCommand(value: unknown): value is string[] {
  return isStringArray(value) && value.length > 0;
}

function readDetect(file: string, value: unknown): DetectRule[] {
  const problem =
    'detect의 항목은 {"file": 경로, "command": [명령]}이나 {"script": 이름}이다.';
  if (!Array.isArray(value) || value.length === 0) throw invalid(file, problem);
  return value.map((rule): DetectRule => {
    if (!isRecord(rule)) throw invalid(file, problem);
    const keys = Object.keys(rule).sort().join(",");
    if (keys === "command,file" && typeof rule.file === "string") {
      if (rule.file !== "" && isCommand(rule.command)) {
        return { file: rule.file, command: rule.command };
      }
    }
    if (keys === "script" && typeof rule.script === "string") {
      if (rule.script !== "") return { script: rule.script };
    }
    throw invalid(file, problem);
  });
}

export function loadChecks(): Map<string, CheckDefinition> {
  const checks = new Map<string, CheckDefinition>();
  for (const name of listFiles(CHECKS_DIR, ".json")) {
    const file = join(CHECKS_DIR, name);
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      throw invalid(file, "JSON으로 읽을 수 없다.");
    }
    if (!isRecord(data)) throw invalid(file, "객체가 아니다.");
    const { id, title, command, builtin, detect } = data;
    if (id !== name.slice(0, -".json".length)) {
      throw invalid(file, "id가 파일 이름과 다르다.");
    }
    if (typeof title !== "string" || title === "") {
      throw invalid(file, "title이 없다.");
    }
    if (builtin !== undefined) {
      if (
        command !== undefined ||
        detect !== undefined ||
        !isBuiltinCheck(builtin)
      ) {
        throw invalid(
          file,
          "builtin이 엔진에 없는 이름이거나 command, detect와 함께 적혀 있다.",
        );
      }
      checks.set(id, { id, title, builtin });
      continue;
    }
    if ((command === undefined) === (detect === undefined)) {
      throw invalid(file, "command와 detect 중 하나만 쓴다.");
    }
    let fixed: string[] | null = null;
    if (command !== undefined) {
      if (!isCommand(command)) {
        throw invalid(file, "command가 문자열 배열이 아니거나 비어 있다.");
      }
      fixed = command;
    }
    checks.set(id, {
      id,
      title,
      command: fixed,
      detect: detect === undefined ? [] : readDetect(file, detect),
    });
  }
  return checks;
}

export function loadStages(
  checks: Map<string, CheckDefinition>,
): StageDefinition[] {
  const stages: StageDefinition[] = [];
  for (const name of listFiles(STAGES_DIR, ".md")) {
    const file = join(STAGES_DIR, name);
    const match = FRONTMATTER.exec(readFileSync(file, "utf8"));
    if (!match) throw invalid(file, "머리말이 없다.");
    let data: unknown;
    try {
      data = Bun.YAML.parse(match[1] ?? "");
    } catch {
      throw invalid(file, "머리말을 YAML로 읽을 수 없다.");
    }
    if (!isRecord(data)) throw invalid(file, "머리말이 객체가 아니다.");
    const { id, title } = data;
    const stageChecks = data.checks;
    const instruction = (match[2] ?? "").trim();
    if (id !== name.slice(0, -".md".length)) {
      throw invalid(file, "id가 파일 이름과 다르다.");
    }
    if (typeof title !== "string" || title === "") {
      throw invalid(file, "title이 없다.");
    }
    if (!isStringArray(stageChecks) || stageChecks.length === 0) {
      throw invalid(
        file,
        "checks가 비어 있다. 검사 없이 끝나는 단계는 둘 수 없다.",
      );
    }
    const unknown = stageChecks.find((check) => !checks.has(check));
    if (unknown !== undefined) {
      throw invalid(file, `정의되지 않은 검사를 쓴다: ${unknown}`);
    }
    if (instruction === "") throw invalid(file, "지시문이 비어 있다.");
    stages.push({ id, title, checks: stageChecks, instruction });
  }
  if (stages.length === 0) throw invalid(STAGES_DIR, "단계 정의가 없다.");
  return stages;
}

// 이 내장 검사를 쓰는 검사의 ID다. 기록에는 검사의 ID만 남아서 기록을 읽을 때 쓴다.
export function builtinCheckIds(builtin: BuiltinCheck): Set<string> {
  const ids = new Set<string>();
  for (const check of loadChecks().values()) {
    if ("builtin" in check && check.builtin === builtin) ids.add(check.id);
  }
  return ids;
}

export function stageHasBuiltin(
  stageId: string,
  builtin: BuiltinCheck,
): boolean {
  const checks = loadChecks();
  const stage = loadStages(checks).find((item) => item.id === stageId);
  if (stage === undefined) return false;
  return stage.checks.some((id) => {
    const check = checks.get(id);
    return (
      check !== undefined && "builtin" in check && check.builtin === builtin
    );
  });
}
