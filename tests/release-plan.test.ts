import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { levelOfTitle, planRelease } from "../scripts/release-plan.ts";

const SCRIPT = join(import.meta.dir, "..", "scripts", "release-plan.ts");
const BEFORE_RULE = "2026-01-01T00:00:00Z";
const AFTER_RULE = "2027-01-01T00:00:00Z";

let repo = "";

function git(date: string, ...args: string[]): void {
  const result = spawnSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "test",
      GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "test",
      GIT_COMMITTER_EMAIL: "test@example.invalid",
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
    },
  });
  if (result.status !== 0) throw new Error(result.stderr);
}

function commit(title: string, date: string = AFTER_RULE): void {
  writeFileSync(join(repo, "file.txt"), `${title}\n`, { flag: "a" });
  git(date, "add", "file.txt");
  git(date, "commit", "-m", title);
}

function script(...args: string[]) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: repo,
    encoding: "utf8",
    env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null" },
  });
  return { code: result.status, json: JSON.parse(result.stdout) };
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "b58-plan-test-"));
  git(BEFORE_RULE, "init", "--quiet", "--initial-branch=main");
  commit("규칙 이전의 커밋", BEFORE_RULE);
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

test("커밋 제목의 종류가 올릴 자리를 정한다", () => {
  expect(levelOfTitle("feat: update 명령 추가")).toBe("minor");
  expect(levelOfTitle("fix(engine): 깨진 기록 처리")).toBe("patch");
  expect(levelOfTitle("perf: 기록 읽기 단축")).toBe("patch");
  expect(levelOfTitle("docs: 설치 방법 보완")).toBe("none");
  expect(levelOfTitle("ci: 액션 고정")).toBe("none");
  expect(levelOfTitle("feat!: 기록 형식 변경")).toBe("major");
  expect(levelOfTitle("fix(engine)!: 출력 형식 변경")).toBe("major");
});

test("형식이 틀린 제목은 종류가 없다", () => {
  expect(levelOfTitle("update 명령 추가")).toBeNull();
  expect(levelOfTitle("feature: update 명령 추가")).toBeNull();
  expect(levelOfTitle("feat:update 명령 추가")).toBeNull();
  expect(levelOfTitle("Feat: update 명령 추가")).toBeNull();
  expect(levelOfTitle("feat: ")).toBeNull();
});

test("가장 높은 자리 하나만 올린다", () => {
  expect(planRelease("1.2.3", ["fix: a", "docs: b"]).next).toBe("1.2.4");
  expect(planRelease("1.2.3", ["fix: a", "feat: b"]).next).toBe("1.3.0");
  expect(planRelease("1.2.3", ["feat: a", "fix!: b"]).next).toBe("2.0.0");
});

test("버전을 올리는 커밋이 없으면 릴리스하지 않는다", () => {
  const plan = planRelease("1.2.3", [
    "docs: a",
    "ci: b",
    "제목 형식이 없는 커밋",
  ]);

  expect(plan.release).toBe(false);
  expect(plan.next).toBeNull();
});

test("1.0.0 전에는 깨지는 변경이 minor를 올린다", () => {
  expect(planRelease("0.3.1", ["feat!: 기록 형식 변경"]).next).toBe("0.4.0");
});

test("릴리스가 한 번도 없으면 첫 버전을 게시한다", () => {
  expect(planRelease(null, ["docs: a"])).toEqual({
    release: true,
    level: "minor",
    current: null,
    next: "0.1.0",
  });
});

test("plan은 마지막 릴리스 태그 뒤의 커밋으로 다음 버전을 계산한다", () => {
  expect(script("plan").json.next).toBe("0.1.0");

  git(AFTER_RULE, "tag", "v0.1.0");
  commit("docs: 설치 방법 보완");
  expect(script("plan").json.release).toBe(false);

  commit("fix: 깨진 기록 처리");
  expect(script("plan").json.next).toBe("0.1.1");

  git(AFTER_RULE, "tag", "v0.1.1");
  git(AFTER_RULE, "tag", "not-a-release");
  commit("feat: 새 명령");
  const plan = script("plan").json;
  expect(plan.current).toBe("0.1.1");
  expect(plan.next).toBe("0.2.0");
  expect(plan.commits).toEqual(["feat: 새 명령"]);
});

test("plan은 지정한 버전을 그대로 쓴다", () => {
  git(AFTER_RULE, "tag", "v0.9.0");

  const plan = script("plan", "--version", "v1.0.0").json;

  expect(plan.release).toBe(true);
  expect(plan.next).toBe("1.0.0");
});

test("check는 규칙을 정한 뒤의 커밋 제목만 검사한다", () => {
  commit("feat: 새 명령");
  expect(script("check")).toEqual({
    code: 0,
    json: { ok: true, checked: 1, problems: [], next: null },
  });

  commit("새 명령 하나 더");
  const failed = script("check");
  expect(failed.code).toBe(1);
  expect(failed.json.problems).toHaveLength(1);
  expect(failed.json.problems[0]).toContain("새 명령 하나 더");
  expect(failed.json.next).toContain("<종류>: <내용>");
});

test("check --base는 기준 브랜치에 없는 커밋만 검사한다", () => {
  commit("형식이 틀렸지만 이미 main에 있는 커밋");
  git(AFTER_RULE, "switch", "--quiet", "--create", "work");
  commit("fix: 작업 브랜치의 커밋");

  const result = script("check", "--base", "main");

  expect(result.code).toBe(0);
  expect(result.json.checked).toBe(1);
});

test("check --title은 PR 제목의 형식과 올리는 자리를 검사한다", () => {
  git(AFTER_RULE, "switch", "--quiet", "--create", "work");
  commit("fix: 깨진 기록 처리");
  commit("feat: 새 명령");
  const check = (title: string) =>
    script("check", "--base", "main", "--title", title);

  expect(check("feat: 새 명령과 수정").code).toBe(0);
  expect(check("feat!: 새 명령과 수정").code).toBe(0);
  expect(check("새 명령과 수정").json.problems[0]).toContain("PR 제목의 형식");
  expect(check("fix: 새 명령과 수정").json.problems[0]).toContain("낮은 자리");
});
