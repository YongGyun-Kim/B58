import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VERIFIER_AGENT } from "../core/engine/checks.ts";
import { HOOK_NAMES } from "../core/engine/hooks.ts";
import { b58 } from "./helpers.ts";

const SOURCE = join(import.meta.dir, "..", "harness", "claude");
const SKILL = join("skills", "b58", "SKILL.md");
const AGENT = join("agents", `${VERIFIER_AGENT}.md`);
const FRONTMATTER = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/;

type Handler = { type: string; command: string; timeout?: number };
type Group = { matcher?: string; hooks: Handler[] };
type Hooks = Record<string, Group[]>;

let project = "";

function settingsFile(): string {
  return join(project, ".claude", "settings.json");
}

function readSettings(): { hooks: Hooks; [key: string]: unknown } {
  return JSON.parse(readFileSync(settingsFile(), "utf8"));
}

function writeSettings(content: string): void {
  mkdirSync(join(project, ".claude"), { recursive: true });
  writeFileSync(settingsFile(), content);
}

function fragment(): Hooks {
  return JSON.parse(readFileSync(join(SOURCE, "hooks.json"), "utf8"));
}

function commands(hooks: Hooks): string[] {
  return Object.values(hooks).flatMap((groups) =>
    groups.flatMap((group) => group.hooks.map((handler) => handler.command)),
  );
}

function agentDefinition(): { meta: Record<string, unknown>; body: string } {
  const match = FRONTMATTER.exec(readFileSync(join(SOURCE, AGENT), "utf8"));
  if (match === null) throw new Error("검증 에이전트 정의에 머리말이 없다.");
  const meta: unknown = Bun.YAML.parse(match[1] ?? "");
  if (typeof meta !== "object" || meta === null) {
    throw new Error("검증 에이전트 정의의 머리말이 객체가 아니다.");
  }
  return { meta: { ...meta }, body: match[2] ?? "" };
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "b58-init-"));
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

test("init은 스킬, 검증 에이전트, 훅 등록을 프로젝트에 쓴다", () => {
  const { code, json } = b58(project, "init");

  expect(code).toBe(0);
  expect(json.files).toEqual([
    { path: join(".claude", SKILL), status: "created" },
    { path: join(".claude", AGENT), status: "created" },
    { path: join(".claude", "settings.json"), status: "created" },
  ]);
  for (const path of [SKILL, AGENT]) {
    expect(readFileSync(join(project, ".claude", path), "utf8")).toBe(
      readFileSync(join(SOURCE, path), "utf8"),
    );
  }
  expect(readSettings()).toEqual({ hooks: fragment() });
  const ignore = join(project, ".b58", "local", ".gitignore");
  expect(readFileSync(ignore, "utf8")).toBe("*\n");
  expect(existsSync(join(project, ".b58", "config.json"))).toBe(false);
});

test("init을 다시 실행해도 결과가 같다", () => {
  b58(project, "init");
  const before = readFileSync(settingsFile(), "utf8");

  const { json } = b58(project, "init");

  const statuses = json.files.map((file: { status: string }) => file.status);
  expect(statuses).toEqual(["unchanged", "unchanged", "unchanged"]);
  expect(readFileSync(settingsFile(), "utf8")).toBe(before);
});

test("init은 기존 설정과 다른 훅을 그대로 둔다", () => {
  const others = { type: "command", command: "npx prettier --check ." };
  const existing = {
    permissions: { allow: ["Bash(bun test:*)"] },
    hooks: {
      PreToolUse: [{ matcher: "Bash", hooks: [others] }],
      PostToolUse: [{ matcher: "Edit", hooks: [others] }],
    },
  };
  writeSettings(JSON.stringify(existing));

  const { json } = b58(project, "init");

  const settings = readSettings();
  expect(json.files.at(-1).status).toBe("updated");
  expect(settings.permissions).toEqual(existing.permissions);
  expect(settings.hooks.PostToolUse).toEqual(existing.hooks.PostToolUse);
  expect(settings.hooks.PreToolUse).toEqual([
    ...existing.hooks.PreToolUse,
    ...(fragment().PreToolUse ?? []),
  ]);
});

test("init은 전에 쓴 b58 훅을 새 등록으로 바꾼다", () => {
  const others = { type: "command", command: "echo done" };
  const old = { type: "command", command: "b58 hook session-start" };
  const oldStop = { type: "command", command: "b58 hook stop", timeout: 99 };
  writeSettings(
    JSON.stringify({
      hooks: {
        SessionStart: [{ hooks: [old] }],
        Stop: [{ hooks: [others, oldStop] }],
      },
    }),
  );

  b58(project, "init");

  const { hooks } = readSettings();
  expect(hooks.SessionStart).toBeUndefined();
  expect(hooks.Stop).toEqual([{ hooks: [others] }, ...(fragment().Stop ?? [])]);
  const own = commands(hooks).filter((command) => command.startsWith("b58 "));
  expect(own.sort()).toEqual(commands(fragment()).sort());
});

test("init은 읽을 수 없는 설정 파일을 덮어쓰지 않는다", () => {
  for (const content of ["{ 깨진 JSON", "[]", '{"hooks": []}']) {
    writeSettings(content);

    const { code, json } = b58(project, "init");

    expect(code).toBe(2);
    expect(json.error.code).toBe("settings-invalid");
    expect(readFileSync(settingsFile(), "utf8")).toBe(content);
    expect(existsSync(join(project, ".claude", SKILL))).toBe(false);
  }
});

test("init은 기록 폴더가 있는 상위 폴더에 쓴다", () => {
  const nested = join(project, "apps", "web");
  mkdirSync(nested, { recursive: true });
  mkdirSync(join(project, ".b58"));

  const { json } = b58(nested, "init");

  expect(json.root).toBe(realpathSync(project));
  expect(existsSync(join(project, ".claude", SKILL))).toBe(true);
  expect(existsSync(join(nested, ".claude"))).toBe(false);
});

test("기록 폴더가 없으면 init은 git 저장소의 최상위 폴더에 쓴다", () => {
  const nested = join(project, "apps", "web");
  mkdirSync(nested, { recursive: true });
  mkdirSync(join(project, ".git"));

  const { json } = b58(nested, "init");

  expect(json.root).toBe(realpathSync(project));
  expect(existsSync(join(project, ".claude", SKILL))).toBe(true);
  expect(existsSync(join(project, ".b58", "local", ".gitignore"))).toBe(true);
  expect(existsSync(join(nested, ".claude"))).toBe(false);
  expect(existsSync(join(nested, ".b58"))).toBe(false);
});

test("훅 등록은 엔진에 있는 훅만 가리킨다", () => {
  const names = commands(fragment()).map((command) =>
    command.replace(/^b58 hook /, ""),
  );

  expect(names.sort()).toEqual([...HOOK_NAMES].sort());
});

test("검증 에이전트 정의의 이름과 턴 상한은 엔진과 본문에 적힌 값과 같다", () => {
  const { meta, body } = agentDefinition();

  expect(meta.name).toBe(VERIFIER_AGENT);
  expect(typeof meta.maxTurns).toBe("number");
  expect(body).toContain(`상한은 ${meta.maxTurns}턴이다`);
  expect(body).toContain(`\`maxTurns: ${meta.maxTurns}\``);
  const tools = String(meta.disallowedTools).split(/,\s*/);
  for (const tool of ["Agent", "Task", "Edit", "MultiEdit", "NotebookEdit"]) {
    expect(tools).toContain(tool);
  }
  // 임시 파일은 Write로 만든다. 프로젝트 안에 쓰는 호출은 PreToolUse 훅이 거부한다.
  expect(tools).not.toContain("Write");
});

test("스킬은 사용자가 입력할 때만 실행된다", () => {
  const skill = readFileSync(join(SOURCE, SKILL), "utf8");
  const meta = Bun.YAML.parse(FRONTMATTER.exec(skill)?.[1] ?? "");

  expect(meta).toMatchObject({
    name: "b58",
    "disable-model-invocation": true,
  });
  expect(skill).toContain("$ARGUMENTS");
});
