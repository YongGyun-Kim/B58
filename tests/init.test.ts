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
import { APP_SCRIPT } from "../core/engine/app-cli.ts";
import { VERIFIER_AGENT } from "../core/engine/checks.ts";
import { ADVISOR_AGENT } from "../core/engine/retry.ts";
import { HOOK_NAMES } from "../core/engine/hooks.ts";
import { b58 } from "./helpers.ts";

const SOURCE = join(import.meta.dir, "..", "harness", "claude");
const APP_SOURCE = join(
  import.meta.dir,
  "..",
  "core",
  "guardrails",
  "tools",
  "agent-app",
);
const APP_FILES = ["cli.mjs", "command-list.mjs"];
const SKILL = join("skills", "b58", "SKILL.md");
const ADVISOR = join("agents", `${ADVISOR_AGENT}.md`);
const AGENT = join("agents", `${VERIFIER_AGENT}.md`);
const FRONTMATTER = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/;
const START = "새 Claude Code 세션에서 /b58 <할 일>을 입력한다.";
const NOT_WEB = "웹 프로젝트가 아니어서 검증 CLI를 쓰지 않는다.";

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

function writeProjectFile(path: string, content: string): void {
  writeFileSync(join(project, path), content);
}

function readProjectFile(path: string): string {
  return readFileSync(join(project, path), "utf8");
}

function writePackage(data: object, indent: string | number = 2): string {
  const text = `${JSON.stringify(data, null, indent)}\n`;
  writeProjectFile("package.json", text);
  return text;
}

function appFilePaths(): string[] {
  return APP_FILES.map((name) => join("tools", "agent-app", name));
}

function agentDefinition(path = AGENT): {
  meta: Record<string, unknown>;
  body: string;
} {
  const match = FRONTMATTER.exec(readFileSync(join(SOURCE, path), "utf8"));
  if (match === null) throw new Error(`${path}에 머리말이 없다.`);
  const meta: unknown = Bun.YAML.parse(match[1] ?? "");
  if (typeof meta !== "object" || meta === null) {
    throw new Error(`${path}의 머리말이 객체가 아니다.`);
  }
  return { meta: { ...meta }, body: match[2] ?? "" };
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "b58-init-"));
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

test("init은 스킬, 검증 에이전트, 판단 에이전트, 훅 등록을 프로젝트에 쓴다", () => {
  const { code, json } = b58(project, "init");

  expect(code).toBe(0);
  expect(json.files).toEqual([
    { path: join(".claude", SKILL), status: "created" },
    { path: join(".claude", ADVISOR), status: "created" },
    { path: join(".claude", AGENT), status: "created" },
    { path: join(".claude", "settings.json"), status: "created" },
  ]);
  for (const path of [SKILL, ADVISOR, AGENT]) {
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
  expect(statuses).toEqual([
    "unchanged",
    "unchanged",
    "unchanged",
    "unchanged",
  ]);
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

test("웹 프로젝트면 init은 검증 CLI를 쓰고 scripts.app과 .gitignore를 더한다", () => {
  const data = {
    name: "web",
    scripts: { dev: "vite" },
    dependencies: { react: "^19.0.0" },
  };
  writePackage(data, 4);

  const { code, json } = b58(project, "init");

  expect(code).toBe(0);
  expect(json.files.slice(4)).toEqual([
    ...appFilePaths().map((path) => ({ path, status: "created" })),
    { path: "package.json", status: "updated" },
    { path: ".gitignore", status: "created" },
  ]);
  for (const [index, path] of appFilePaths().entries()) {
    expect(readProjectFile(path)).toBe(
      readFileSync(join(APP_SOURCE, APP_FILES[index] ?? ""), "utf8"),
    );
  }
  const scripts = { dev: "vite", app: APP_SCRIPT };
  expect(readProjectFile("package.json")).toBe(
    `${JSON.stringify({ ...data, scripts }, null, 4)}\n`,
  );
  expect(readProjectFile(".gitignore")).toBe(".agent-app/\n");
  expect(existsSync(join(project, "agent-app.config.json"))).toBe(false);
  expect(json.appCli).toEqual({
    web: true,
    reason: null,
    script: APP_SCRIPT,
    playwright: false,
    next: "npm i -D playwright로 playwright를 설치한 뒤 npm run app -- doctor를 실행한다.",
  });
  expect(json.next).toBe(
    `검증 CLI가 쓰는 playwright가 없다. npm i -D playwright를 실행한다. 그 뒤에 ${START}`,
  );
});

test("init은 package.json의 들여쓰기와 끝의 줄바꿈을 그대로 둔다", () => {
  const data = { name: "web", devDependencies: { next: "^16.0.0" } };
  writeProjectFile("package.json", JSON.stringify(data, null, "\t"));

  b58(project, "init");

  expect(readProjectFile("package.json")).toBe(
    JSON.stringify({ ...data, scripts: { app: APP_SCRIPT } }, null, "\t"),
  );
});

test("init은 이미 있는 scripts.app을 바꾸지 않고 그 사실을 결과에 적는다", () => {
  const text = writePackage({
    scripts: { app: "vite --open" },
    dependencies: { react: "^19.0.0" },
    devDependencies: { playwright: "^1.65.0" },
  });

  const { json } = b58(project, "init");

  expect(readProjectFile("package.json")).toBe(text);
  expect(json.files).toContainEqual({
    path: "package.json",
    status: "unchanged",
  });
  expect(json.appCli).toMatchObject({ web: true, script: "vite --open" });
  expect(json.appCli.next).toBe(
    `package.json의 scripts.app에 검증 CLI가 아닌 명령이 있다. b58 init은 이 값을 바꾸지 않는다. 검증 CLI를 쓰려면 사용자가 scripts.app을 "${APP_SCRIPT}"로 바꾼다.`,
  );
  expect(json.next).toBe(START);
});

test(".gitignore에 .agent-app이 없을 때만 줄을 바꿔 더한다", () => {
  writePackage({ dependencies: { react: "^19.0.0" } });
  writeProjectFile(".gitignore", "node_modules");

  const first = b58(project, "init").json;

  expect(readProjectFile(".gitignore")).toBe("node_modules\n.agent-app/\n");
  expect(first.files).toContainEqual({ path: ".gitignore", status: "updated" });

  writeProjectFile(".gitignore", "dist\n/.agent-app\n");
  const second = b58(project, "init").json;

  expect(readProjectFile(".gitignore")).toBe("dist\n/.agent-app\n");
  expect(second.files).toContainEqual({
    path: ".gitignore",
    status: "unchanged",
  });
});

test("웹 프로젝트가 아니거나 package.json을 읽을 수 없으면 검증 CLI를 쓰지 않고 이유를 적는다", () => {
  const cases = [
    { content: null, reason: "package.json이 없다." },
    {
      content: '{"dependencies":{"express":"^5.0.0"}}\n',
      reason:
        "package.json의 dependencies와 devDependencies에 react와 next가 없다.",
    },
    { content: "{ 깨진 JSON", reason: "package.json을 JSON으로 읽을 수 없다." },
  ];
  for (const { content, reason } of cases) {
    rmSync(join(project, "package.json"), { force: true });
    if (content !== null) writeProjectFile("package.json", content);

    const { code, json } = b58(project, "init");

    expect(code).toBe(0);
    expect(json.files.map((file: { path: string }) => file.path)).toEqual([
      join(".claude", SKILL),
      join(".claude", ADVISOR),
      join(".claude", AGENT),
      join(".claude", "settings.json"),
    ]);
    expect(json.appCli).toEqual({
      web: false,
      reason,
      script: null,
      playwright: false,
      next: NOT_WEB,
    });
    expect(json.next).toBe(START);
    expect(existsSync(join(project, "tools"))).toBe(false);
    expect(existsSync(join(project, ".gitignore"))).toBe(false);
    if (content !== null) expect(readProjectFile("package.json")).toBe(content);
  }
});

test("init을 다시 실행하면 검증 CLI의 파일은 그대로이고 고친 파일은 엔진의 것으로 바뀐다", () => {
  writePackage({ dependencies: { react: "^19.0.0" } });
  b58(project, "init");
  const written = ["package.json", ".gitignore", ...appFilePaths()];
  const before = written.map(readProjectFile);

  const again = b58(project, "init").json;

  const statuses = again.files.map((file: { status: string }) => file.status);
  expect(statuses).toEqual(Array(statuses.length).fill("unchanged"));
  expect(written.map(readProjectFile)).toEqual(before);

  const [cli = ""] = appFilePaths();
  writeProjectFile(cli, "// 오래된 판\n");
  const updated = b58(project, "init").json;

  expect(updated.files).toContainEqual({ path: cli, status: "updated" });
  expect(readProjectFile(cli)).toBe(
    readFileSync(join(APP_SOURCE, "cli.mjs"), "utf8"),
  );
});

test("Next.js 프로젝트면 init은 검증 CLI의 주소를 3000번 포트로 쓰고, 설정 파일이 있으면 그대로 둔다", () => {
  writePackage({
    dependencies: { next: "^16.0.0", react: "^19.0.0" },
    devDependencies: { playwright: "^1.65.0" },
  });

  const first = b58(project, "init").json;

  expect(first.files.at(-1)).toEqual({
    path: "agent-app.config.json",
    status: "created",
  });
  expect(JSON.parse(readProjectFile("agent-app.config.json"))).toEqual({
    appUrl: "http://localhost:3000",
  });
  expect(first.appCli.next).toBe("npm run app -- doctor를 실행한다.");

  writeProjectFile(
    "agent-app.config.json",
    '{"appUrl":"http://localhost:4000"}',
  );
  const second = b58(project, "init").json;

  expect(second.files.at(-1)).toEqual({
    path: "agent-app.config.json",
    status: "unchanged",
  });
  expect(readProjectFile("agent-app.config.json")).toBe(
    '{"appUrl":"http://localhost:4000"}',
  );
});

test("playwright 설치 명령은 잠금 파일에 맞는 패키지 관리자로 쓴다", () => {
  writePackage({ dependencies: { react: "^19.0.0" } });
  writeProjectFile("pnpm-lock.yaml", "");

  const { json } = b58(project, "init");

  expect(json.next).toBe(
    `검증 CLI가 쓰는 playwright가 없다. pnpm add -D playwright를 실행한다. 그 뒤에 ${START}`,
  );
});

test.each([
  { name: VERIFIER_AGENT, path: AGENT },
  { name: ADVISOR_AGENT, path: ADVISOR },
])("$name 정의의 이름과 턴 상한은 엔진과 본문에 적힌 값과 같다", (agent) => {
  const { meta, body } = agentDefinition(agent.path);

  expect(meta.name).toBe(agent.name);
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
