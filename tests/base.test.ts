import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  approveCurrent,
  b58,
  checkOf,
  makeEmptyProject,
  makeProject,
  requestApproval,
  SMALL_REQUIREMENTS,
  writeConventions,
  writeSpec,
} from "./helpers.ts";

const WORK = "add-login";
const ME = "me@example.com";
const DOCUMENT = `docs/work/${WORK}/requirements.md`;
const PAGE = "export default function Page() { return null; }\n";

// project는 사용자의 저장소다. other는 다른 PR이 원격 저장소의 main에 병합되는 것을 흉내 내는 복제본이다.
let project = "";
let remotes = "";
let other = "";

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

function write(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

function identify(root: string, email: string): void {
  git(root, "config", "user.name", "b58");
  git(root, "config", "user.email", email);
  git(root, "config", "commit.gpgsign", "false");
}

function commit(root: string, message: string): void {
  git(root, "add", "-A", "--", ".", ":(exclude,glob)**/.b58/**");
  git(root, "commit", "-q", "-m", message);
}

// 처음 커밋을 만들고 원격 저장소와 연결한다.
function connect(root: string): void {
  git(root, "init", "-q", "-b", "main");
  identify(root, ME);
  commit(root, "처음");
  const origin = join(remotes, "origin.git");
  git(root, "clone", "-q", "--bare", ".", origin);
  git(root, "remote", "add", "origin", origin);
  git(root, "fetch", "-q", "origin");
  git(root, "remote", "set-head", "origin", "main");
  git(remotes, "clone", "-q", origin, other);
  identify(other, "noreply@github.com");
}

// 다른 PR이 병합된 것이다. 커밋한 사람은 GitHub이다.
function land(files: Record<string, string>, title: string): void {
  for (const [path, content] of Object.entries(files)) {
    write(other, path, content);
  }
  commit(other, title);
  git(other, "push", "-q", "origin", "main");
}

function pull(...how: string[]): void {
  git(project, "fetch", "-q", "origin");
  git(project, ...how, "origin/main");
}

function start(root = project): void {
  b58(root, "start", WORK, "--title", "로그인");
  writeSpec(root, WORK, SMALL_REQUIREMENTS, null);
}

function brief(root = project) {
  const { json } = b58(root, "brief");
  return {
    changed: json.changedFiles,
    merged: json.mergedSinceStart.commits.map((line: string) =>
      line.replace(/^[0-9a-f]+ /, ""),
    ),
  };
}

function featureMap(entry: string): string {
  const sections = {
    "가는 길": "주소로 연다.",
    "CLI로 조작": "npm run app -- open /",
    "알려진 함정": "없음",
    "관련 코드": `- \`${entry}\``,
    "실행으로 확인한 기준": "없음",
    "바꾼 작업": "- first-work",
  };
  return [
    "# 화면",
    ...Object.entries(sections).map(
      ([title, body]) => `## ${title}\n\n${body}`,
    ),
  ].join("\n\n");
}

// 기능 지도가 있는 화면 하나를 둔 제품에서 바뀌는 곳이 모두 없음인 작업을 개발 단계까지 보낸다.
function developPage(): void {
  write(project, "tsconfig.json", "{}");
  write(project, "src/app/page.tsx", PAGE);
  write(project, "docs/features/index.md", featureMap("src/app/page.tsx"));
  write(project, "package.json", JSON.stringify({ name: "shop" }));
  writeConventions(project);
  connect(project);
  requestApproval(project, WORK, "로그인", SMALL_REQUIREMENTS, null);
  approveCurrent(project, WORK, "prompt-requirements");
  expect(b58(project, "report").json.nextStage).toBe("10-develop");
}

beforeEach(() => {
  project = makeProject();
  remotes = mkdtempSync(join(tmpdir(), "b58-remotes-"));
  other = join(remotes, "other");
  write(project, "app.txt", "1\n2\n3\n4\n5\n6\n7\n8\n9\n");
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
  rmSync(remotes, { recursive: true, force: true });
});

test("작업 중에 main을 받아 와도 다른 PR의 변경은 이 작업의 변경이 아니다", () => {
  connect(project);
  start();
  write(project, "mine.txt", "내 것\n");
  land({ "screen.txt": "남의 것\n" }, "feat: 화면 (#1)");
  land({ "screen.txt": "남의 것 2\n", "app.txt": "남이 고침\n" }, "fix: 화면");
  pull("merge", "-q", "--ff-only");

  expect(brief()).toEqual({
    changed: ["mine.txt"],
    merged: ["fix: 화면", "feat: 화면 (#1)"],
  });
});

test("main을 병합하거나 그 위로 리베이스한 브랜치에서는 이 작업이 커밋한 변경만 센다", () => {
  connect(project);
  start();
  git(project, "switch", "-q", "-c", "feat");
  write(project, "app.txt", "1\n2\n3\n4\n5\n6\n7\n8\n내가 고침\n");
  commit(project, "내 커밋");
  land(
    {
      "screen.txt": "남의 것\n",
      "app.txt": "남이 고침\n2\n3\n4\n5\n6\n7\n8\n9\n",
    },
    "feat: 화면 (#1)",
  );
  const before = git(project, "rev-parse", "HEAD");
  const expected = {
    changed: ["app.txt"],
    merged: ["feat: 화면 (#1)"],
  };

  pull("merge", "-q", "--no-edit");
  const merged = brief();
  git(project, "reset", "-q", "--hard", before);
  pull("rebase", "-q");
  const rebased = brief();

  expect(merged).toEqual(expected);
  expect(rebased).toEqual(expected);
});

test("사용자가 main에 직접 커밋해서 올린 변경은 이 작업의 변경으로 센다", () => {
  connect(project);
  start();
  land({ "screen.txt": "남의 것\n" }, "feat: 화면 (#1)");
  pull("merge", "-q", "--ff-only");
  write(project, "mine.txt", "내 것\n");
  git(project, "add", "mine.txt");
  git(project, "commit", "-q", "-m", "직접 커밋");
  git(project, "push", "-q", "origin", "main");

  expect(brief()).toEqual({
    changed: ["mine.txt"],
    merged: ["feat: 화면 (#1)"],
  });
});

test("이 작업의 문서를 바꾼 PR부터는 이 작업의 변경으로 센다", () => {
  connect(project);
  start();
  land({ "screen.txt": "남의 것\n" }, "feat: 화면 (#1)");
  land(
    { "mine.txt": "내 것\n", [DOCUMENT]: SMALL_REQUIREMENTS },
    "feat: 로그인 (#2)",
  );
  rmSync(join(project, DOCUMENT));
  pull("merge", "-q", "--ff-only");

  expect(brief()).toEqual({
    changed: ["mine.txt"],
    merged: ["feat: 화면 (#1)"],
  });
});

test("작업 문서 없이 병합한 PR은 이 작업의 것이어도 빠지고 mergedSinceStart에 보인다", () => {
  connect(project);
  start();
  land({ "mine.txt": "내 것\n" }, "feat: 로그인 일부 (#1)");
  pull("merge", "-q", "--ff-only");

  expect(brief()).toEqual({
    changed: [],
    merged: ["feat: 로그인 일부 (#1)"],
  });
});

test("병합하지 않은 커밋에서 시작한 작업은 그 커밋이 스쿼시로 병합된 main으로 옮겨도 자기 변경만 센다", () => {
  connect(project);
  git(project, "switch", "-q", "-c", "earlier");
  write(project, "earlier.txt", "앞 작업\n");
  commit(project, "앞 작업");
  start();
  write(project, "mine.txt", "내 것\n");
  land({ "earlier.txt": "앞 작업\n" }, "feat: 앞 작업 (#1)");
  land({ "screen.txt": "남의 것\n" }, "feat: 화면 (#2)");
  git(project, "switch", "-q", "main");
  pull("merge", "-q", "--ff-only");

  expect(brief()).toEqual({
    changed: ["mine.txt"],
    merged: ["feat: 화면 (#2)", "feat: 앞 작업 (#1)"],
  });
});

test("시작 커밋과 받아 온 커밋을 합칠 수 없으면 시작 커밋과 비교한다", () => {
  connect(project);
  git(project, "switch", "-q", "-c", "earlier");
  write(project, "earlier.txt", "앞 작업\n");
  commit(project, "앞 작업");
  start();
  land({ "earlier.txt": "앞 작업을 더 고침\n" }, "feat: 앞 작업 (#1)");
  git(project, "switch", "-q", "main");
  pull("merge", "-q", "--ff-only");

  expect(brief()).toEqual({ changed: ["earlier.txt"], merged: [] });
});

test("저장소의 하위 폴더에 있는 프로젝트에서도 받아 온 변경을 뺀다", () => {
  const repository = makeEmptyProject();
  try {
    const root = join(repository, "packages", "app");
    write(root, "app.txt", "처음\n");
    mkdirSync(join(root, ".b58"));
    connect(repository);
    start(root);
    write(root, "mine.txt", "내 것\n");
    rmSync(join(root, DOCUMENT));
    land({ "packages/app/app.txt": "남이 고침\n" }, "feat: 화면 (#1)");
    land(
      { [`packages/app/${DOCUMENT}`]: SMALL_REQUIREMENTS },
      "feat: 로그인 (#2)",
    );
    git(repository, "fetch", "-q", "origin");
    git(repository, "merge", "-q", "--ff-only", "origin/main");

    expect(brief(root)).toEqual({
      changed: ["mine.txt"],
      merged: ["feat: 화면 (#1)"],
    });
  } finally {
    rmSync(repository, { recursive: true, force: true });
  }
});

test("받아 온 커밋은 최근 10개까지 보여 주고 나머지는 수만 준다", () => {
  connect(project);
  start();
  for (let count = 1; count <= 12; count += 1) {
    write(other, "screen.txt", `${count}\n`);
    commit(other, `커밋 ${count}`);
  }
  git(other, "push", "-q", "origin", "main");
  pull("merge", "-q", "--ff-only");

  const { mergedSinceStart } = b58(project, "brief").json;

  expect(mergedSinceStart.omitted).toBe(2);
  expect(mergedSinceStart.commits).toHaveLength(10);
  expect(mergedSinceStart.commits[0]).toEndWith(" 커밋 12");
  expect(mergedSinceStart.commits.at(-1)).toEndWith(" 커밋 3");
});

test("declared-changes 검사는 받아 온 화면, 새 화면, 의존성, 실행 파일을 이 작업의 변경으로 보지 않는다", () => {
  developPage();
  land(
    {
      "src/app/page.tsx": `${PAGE}// 남이 고침\n`,
      "src/app/orders/page.tsx": PAGE,
      "package.json": JSON.stringify({
        name: "shop",
        dependencies: { zod: "4" },
        bin: { shop: "cli.js" },
      }),
    },
    "feat: 주문 화면 (#1)",
  );
  pull("merge", "-q", "--ff-only");

  const { json } = b58(project, "report");

  expect(checkOf(json, "declared-changes").passed).toBe(true);
});

test("declared-changes 검사는 main을 받아 온 뒤에도 이 작업이 선언하지 않고 바꾼 것을 찾는다", () => {
  developPage();
  land(
    {
      "src/app/page.tsx": `${PAGE}// 남이 고침\n`,
      "package.json": JSON.stringify({
        name: "shop",
        dependencies: { zod: "4" },
      }),
    },
    "feat: 화면 (#1)",
  );
  pull("merge", "-q", "--ff-only");
  write(project, "src/app/page.tsx", `${PAGE}// 내가 고침\n`);
  write(
    project,
    "package.json",
    JSON.stringify({ name: "shop", dependencies: { ky: "1", zod: "4" } }),
  );

  const check = checkOf(b58(project, "report").json, "declared-changes");

  expect(check.passed).toBe(false);
  expect(check.output?.problems).toEqual([
    expect.stringContaining('"바꿈 index"'),
    expect.stringContaining('"의존성"에 없다: ky.'),
  ]);
});

test("criteria-tests 검사는 받아 온 PR의 테스트를 이 작업의 테스트로 세지 않는다", () => {
  rmSync(join(project, "tests", "login.test.ts"));
  connect(project);
  requestApproval(project, WORK, "로그인", SMALL_REQUIREMENTS, null);
  approveCurrent(project, WORK, "prompt-requirements");
  b58(project, "report");
  land(
    { "tests/other.test.ts": 'test("FR1 다른 작업의 기준", () => {});\n' },
    "feat: 다른 작업 (#1)",
  );
  pull("merge", "-q", "--ff-only");

  const others = checkOf(b58(project, "report").json, "criteria-tests");
  write(project, "tests/mine.test.ts", 'test("FR1 로그인", () => {});\n');
  const mine = checkOf(b58(project, "report").json, "criteria-tests");

  expect(others.passed).toBe(false);
  expect(mine.passed).toBe(true);
});
