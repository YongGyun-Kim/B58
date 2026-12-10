import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { parseArgs } from "node:util";

export type Level = "none" | "patch" | "minor" | "major";

type Commit = { sha: string; date: string; title: string };

const LEVEL_BY_TYPE: Record<string, Level> = {
  feat: "minor",
  fix: "patch",
  perf: "patch",
  revert: "patch",
  build: "none",
  chore: "none",
  ci: "none",
  docs: "none",
  refactor: "none",
  style: "none",
  test: "none",
};
const LEVELS: Level[] = ["none", "patch", "minor", "major"];
const TITLE_FORMAT = /^([a-z]+)(\([^()]+\))?(!)?: \S/;
const VERSION_FORMAT = /^(\d+)\.(\d+)\.(\d+)$/;
const FIRST_VERSION = "0.1.0";
export const TITLE_RULE_SINCE = "2026-12-10T18:28:56Z";

const TITLE_RULE = `커밋 제목은 "<종류>: <내용>" 형식으로 쓴다. 예: "feat: update 명령 추가", "fix(engine): 깨진 기록을 읽을 때의 오류 수정".
종류와 버전: feat는 minor, fix·perf·revert는 patch를 올린다. ${Object.keys(
  LEVEL_BY_TYPE,
)
  .filter((type) => LEVEL_BY_TYPE[type] === "none")
  .join("·")}는 버전을 올리지 않는다.
기존 사용자의 것이 깨지는 변경은 종류 뒤에 느낌표를 붙인다. 예: "feat!: 기록 형식 변경". 1.0.0 전에는 minor를, 그 뒤에는 major를 올린다.`;

export function levelOfTitle(title: string): Level | null {
  const match = TITLE_FORMAT.exec(title);
  if (match === null) return null;
  const level = LEVEL_BY_TYPE[match[1] ?? ""];
  if (level === undefined) return null;
  return match[3] === "!" ? "major" : level;
}

export function planRelease(current: string | null, titles: string[]) {
  if (current === null) {
    return {
      release: true,
      level: "minor" as Level,
      current,
      next: FIRST_VERSION,
    };
  }
  const match = VERSION_FORMAT.exec(current);
  const [major = 0, minor = 0, patch = 0] = (match ?? []).slice(1).map(Number);
  const highest = titles.reduce<Level>((level, title) => {
    const found = levelOfTitle(title) ?? "none";
    return LEVELS.indexOf(found) > LEVELS.indexOf(level) ? found : level;
  }, "none");
  const level = highest === "major" && major === 0 ? "minor" : highest;
  const next = {
    none: null,
    patch: `${major}.${minor}.${patch + 1}`,
    minor: `${major}.${minor + 1}.0`,
    major: `${major + 1}.0.0`,
  }[level];
  return { release: next !== null, level, current, next };
}

const USAGE = `bun scripts/release-plan.ts plan [--version <버전>]
bun scripts/release-plan.ts check [--base <기준 브랜치>] [--title <PR 제목>]`;

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

function git(...args: string[]): string {
  const result = spawnSync("git", args, { encoding: "utf8" });
  if (result.status !== 0) {
    fail(`git ${args.join(" ")} 명령이 실패했다.\n${result.stderr ?? ""}`);
  }
  return (result.stdout ?? "").trim();
}

function lastReleaseTag(): string | null {
  const tags = git("tag", "--merged", "HEAD", "--sort=-v:refname").split("\n");
  return tags.find((tag) => VERSION_FORMAT.test(tag.replace(/^v/, ""))) ?? null;
}

function commitsIn(range: string[]): Commit[] {
  const log = git("log", "--no-merges", "--format=%H%x09%cI%x09%s", ...range);
  return log
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const [sha = "", date = "", ...title] = line.split("\t");
      return { sha, date, title: title.join("\t") };
    });
}

function sinceLastRelease(): { tag: string | null; commits: Commit[] } {
  const tag = lastReleaseTag();
  return {
    tag,
    commits: commitsIn(tag === null ? ["HEAD"] : [`${tag}..HEAD`]),
  };
}

function report(lines: string[], outputs: Record<string, string>): void {
  const { GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  if (GITHUB_STEP_SUMMARY) {
    appendFileSync(GITHUB_STEP_SUMMARY, `${lines.join("\n\n")}\n`);
  }
  if (GITHUB_OUTPUT) {
    const text = Object.entries(outputs).map(
      ([key, value]) => `${key}=${value}`,
    );
    appendFileSync(GITHUB_OUTPUT, `${text.join("\n")}\n`);
  }
}

function plan(requested: string | undefined): void {
  const { tag, commits } = sinceLastRelease();
  const current = tag === null ? null : tag.replace(/^v/, "");
  const titles = commits.map((commit) => commit.title);
  let result = planRelease(current, titles);
  if (requested !== undefined) {
    const next = requested.replace(/^v/, "");
    if (!VERSION_FORMAT.test(next)) fail(`버전 형식이 틀렸다: ${requested}`);
    result = { ...result, release: true, next };
  }
  const reasons = commits
    .filter((commit) => (levelOfTitle(commit.title) ?? "none") !== "none")
    .map((commit) => `- ${commit.title}`);
  report(
    result.release
      ? [`다음 릴리스: v${result.next} (지금 ${current ?? "없음"})`, ...reasons]
      : ["릴리스 없음: 마지막 릴리스 뒤에 버전을 올리는 커밋이 없다."],
    { release: String(result.release), version: result.next ?? "" },
  );
  console.log(JSON.stringify({ ...result, commits: titles }, null, 2));
}

function check(base: string | undefined, prTitle: string | undefined): void {
  const commits =
    base === undefined
      ? sinceLastRelease().commits
      : commitsIn(["HEAD", `^${base}`]);
  const since = Date.parse(TITLE_RULE_SINCE);
  const checked = commits.filter((commit) => Date.parse(commit.date) >= since);
  const problems = checked
    .filter((commit) => levelOfTitle(commit.title) === null)
    .map(
      (commit) =>
        `커밋 제목의 형식이 틀렸다: ${commit.sha.slice(0, 7)} ${commit.title}`,
    );
  if (prTitle !== undefined) {
    const rank = (title: string) =>
      LEVELS.indexOf(levelOfTitle(title) ?? "none");
    const highest = Math.max(0, ...checked.map((commit) => rank(commit.title)));
    if (levelOfTitle(prTitle) === null) {
      problems.push(`PR 제목의 형식이 틀렸다: ${prTitle}`);
    } else if (rank(prTitle) < highest) {
      problems.push(
        `PR 제목의 종류가 커밋의 종류보다 낮은 자리를 올린다. 스쿼시 병합하면 PR 제목이 커밋 제목이 되어 버전이 덜 올라간다. PR 제목: ${prTitle}`,
      );
    }
  }
  const ok = problems.length === 0;
  console.log(
    JSON.stringify(
      {
        ok,
        checked: checked.length,
        problems,
        next: ok ? null : `제목을 고친다. ${TITLE_RULE}`,
      },
      null,
      2,
    ),
  );
  if (!ok) {
    report([...problems.map((problem) => `- ${problem}`), TITLE_RULE], {});
    process.exit(1);
  }
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      version: { type: "string" },
      base: { type: "string" },
      title: { type: "string" },
    },
  });
  const [command, ...rest] = positionals;
  const { version, base, title } = values;
  if (rest.length > 0) fail(USAGE);
  if (command === "plan" && base === undefined && title === undefined) {
    plan(version);
  } else if (command === "check" && version === undefined) {
    check(base, title);
  } else {
    fail(USAGE);
  }
}
