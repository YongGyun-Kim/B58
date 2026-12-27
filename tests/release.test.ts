import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeSpec } from "./helpers.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "core", "engine", "cli.ts");
const PACKAGE = join(ROOT, "scripts", "package.ts");
const INSTALL = join(ROOT, "scripts", "install.sh");
const SLOW = 120_000;

type Release = "v1" | "v2" | "tampered";

let sandbox = "";
let served: Release = "v1";
let server: ReturnType<typeof Bun.serve> | undefined;
let releaseUrl = "";

async function run(command: string[], cwd: string = sandbox) {
  const child = Bun.spawn(command, {
    cwd,
    env: { ...process.env, HOME: sandbox, B58_RELEASE_URL: releaseUrl },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, stdout: stdout.trim(), stderr: stderr.trim() };
}

async function buildRelease(name: Release, version: string): Promise<void> {
  const out = join(sandbox, "releases", name);
  const bun = process.execPath;
  const common = ["--version", version, "--out", out];
  const built = await run([bun, PACKAGE, "build", ...common, "current"], ROOT);
  if (built.code !== 0) throw new Error(built.stderr);
  const listed = await run([bun, PACKAGE, "manifest", ...common], ROOT);
  if (listed.code !== 0) throw new Error(listed.stderr);
}

async function install(release: Release) {
  served = release;
  const bin = mkdtempSync(join(sandbox, "bin-"));
  const child = Bun.spawn(["sh", INSTALL], {
    env: {
      ...process.env,
      HOME: sandbox,
      B58_RELEASE_URL: releaseUrl,
      B58_INSTALL_DIR: bin,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { bin, b58: join(bin, "b58"), code, stdout, stderr };
}

beforeAll(async () => {
  sandbox = mkdtempSync(join(tmpdir(), "b58-release-test-"));
  await buildRelease("v1", "1.0.0");
  await buildRelease("v2", "1.1.0");
  const tampered = join(sandbox, "releases", "tampered");
  cpSync(join(sandbox, "releases", "v2"), tampered, { recursive: true });
  const asset = readdirSync(tampered).find((name) => name.endsWith(".gz"));
  appendFileSync(join(tampered, asset ?? ""), "x");

  server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const file = Bun.file(join(sandbox, "releases", served, pathname));
      return (await file.exists())
        ? new Response(file)
        : new Response("not found", { status: 404 });
    },
  });
  releaseUrl = `http://localhost:${server.port}`;
}, SLOW);

afterAll(() => {
  server?.stop(true);
  rmSync(sandbox, { recursive: true, force: true });
});

test(
  "설치 스크립트는 체크섬을 확인한 실행 파일을 설치한다",
  async () => {
    const installed = await install("v1");

    expect(installed.code).toBe(0);
    expect(installed.stdout).toContain("B58 1.0.0 설치를 마쳤어요.");
    expect((await run([installed.b58, "--version"])).stdout).toBe("1.0.0");
    expect(existsSync(join(installed.bin, "B58"))).toBe(true);
  },
  SLOW,
);

test(
  "설치 스크립트는 체크섬이 다른 파일을 설치하지 않는다",
  async () => {
    const installed = await install("tampered");

    expect(installed.code).toBe(1);
    expect(installed.stderr).toContain("체크섬이 달라요");
    expect(readdirSync(installed.bin)).toEqual([]);
  },
  SLOW,
);

test(
  "설치한 실행 파일은 안에 담긴 단계 정의로 동작한다",
  async () => {
    const { b58 } = await install("v1");
    const project = mkdtempSync(join(sandbox, "project-"));
    mkdirSync(join(project, ".b58"));
    writeFileSync(
      join(project, ".b58", "config.json"),
      JSON.stringify({ checks: { lint: { command: ["true"] } } }),
    );

    const started = await run(
      [b58, "start", "add-login", "--title", "로그인"],
      project,
    );
    writeSpec(project, "add-login");
    const reported = await run([b58, "report"], project);

    expect(JSON.parse(started.stdout).stage.id).toBe("05-requirements");
    expect(JSON.parse(reported.stdout).checks).toMatchObject([
      { id: "spec-format", passed: true },
      { id: "conventions", passed: true },
      { id: "approval", passed: false, output: { status: "none" } },
    ]);
    const events = join(project, ".b58", "work", "add-login", "events.jsonl");
    expect(readFileSync(events, "utf8")).toContain('"engine":"1.0.0"');
  },
  SLOW,
);

test(
  "설치한 실행 파일의 init은 안에 담긴 연결부 파일과 검증 CLI를 쓴다",
  async () => {
    const { b58 } = await install("v1");
    const project = mkdtempSync(join(sandbox, "project-"));
    writeFileSync(
      join(project, "package.json"),
      JSON.stringify({ dependencies: { react: "^19.0.0" } }),
    );

    const result = await run([b58, "init"], project);

    expect(result.code).toBe(0);
    const source = join(ROOT, "harness", "claude");
    for (const path of [
      "skills/b58/SKILL.md",
      "agents/b58-advisor.md",
      "agents/b58-verifier.md",
    ]) {
      expect(readFileSync(join(project, ".claude", path), "utf8")).toBe(
        readFileSync(join(source, path), "utf8"),
      );
    }
    const appSource = join(ROOT, "core", "guardrails", "tools", "agent-app");
    for (const name of ["cli.mjs", "command-list.mjs"]) {
      expect(
        readFileSync(join(project, "tools", "agent-app", name), "utf8"),
      ).toBe(readFileSync(join(appSource, name), "utf8"));
    }
    const settings = readFileSync(
      join(project, ".claude", "settings.json"),
      "utf8",
    );
    expect(JSON.parse(settings).hooks).toEqual(
      JSON.parse(readFileSync(join(source, "hooks.json"), "utf8")),
    );
  },
  SLOW,
);

test(
  "update --check는 새 버전이 있는지만 알린다",
  async () => {
    const { b58 } = await install("v1");

    const same = JSON.parse((await run([b58, "update", "--check"])).stdout);
    served = "v2";
    const newer = JSON.parse((await run([b58, "update", "--check"])).stdout);

    expect(same).toEqual({
      current: "1.0.0",
      latest: "1.0.0",
      updateAvailable: false,
      updated: false,
    });
    expect(newer.updateAvailable).toBe(true);
    expect(newer.updated).toBe(false);
    expect((await run([b58, "--version"])).stdout).toBe("1.0.0");
  },
  SLOW,
);

test(
  "update는 실행 파일을 새 버전으로 바꾼다",
  async () => {
    const { b58, bin } = await install("v1");
    served = "v2";

    const first = JSON.parse((await run([b58, "update"])).stdout);
    const second = JSON.parse((await run([b58, "update"])).stdout);

    expect(first.updated).toBe(true);
    expect(second.updated).toBe(false);
    expect((await run([b58, "--version"])).stdout).toBe("1.1.0");
    expect(readdirSync(bin).filter((name) => name.startsWith("."))).toEqual([]);
  },
  SLOW,
);

test(
  "update는 체크섬이 다르면 실행 파일을 바꾸지 않는다",
  async () => {
    const { b58, bin } = await install("v1");
    served = "tampered";

    const result = await run([b58, "update"]);

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stderr).error.code).toBe("update-checksum");
    expect((await run([b58, "--version"])).stdout).toBe("1.0.0");
    expect(readdirSync(bin).filter((name) => name.startsWith("."))).toEqual([]);
  },
  SLOW,
);

test("소스에서 실행한 엔진은 update를 거부한다", async () => {
  const result = await run([process.execPath, CLI, "update"]);

  expect(result.code).toBe(2);
  expect(JSON.parse(result.stderr).error.code).toBe("not-installed");
});
