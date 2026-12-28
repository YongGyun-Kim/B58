import { spawnSync } from "node:child_process";
import { RECORD_DIR, type WorkState } from "./record.ts";
import { WORK_DOCS_DIR } from "./spec.ts";

const GIT_TIMEOUT_MS = 30_000;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const MERGED_LIST_LIMIT = 10;
// 기본 브랜치를 가리키는 원격 추적 브랜치다. origin/HEAD가 없는 저장소에서는 흔한 이름을 차례로 본다.
const DEFAULT_BRANCHES = [
  "refs/remotes/origin/HEAD",
  "refs/remotes/origin/main",
  "refs/remotes/origin/master",
];

function git(root: string, args: string[]): string | null {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: MAX_OUTPUT_BYTES,
  });
  if (result.error !== undefined || result.status !== 0) return null;
  return result.stdout;
}

// -z를 준 git의 출력을 나눈다.
function items(output: string): string[] {
  return output.split("\0").filter((item) => item !== "");
}

// git 저장소가 아니거나 커밋이 없거나 git을 실행할 수 없으면 null이다.
export function headCommit(root: string): string | null {
  const head = git(root, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  return head === null ? null : head.trim() || null;
}

// commit과 지금 작업 트리의 차이다. 커밋한 변경, 커밋하지 않은 변경, 추적하지 않는 새 파일을 모두 넣는다.
// 경로는 root에서 본 상대 경로이고, root 밖의 파일과 기록 폴더의 파일은 뺀다.
export function changesSince(root: string, commit: string): string[] | null {
  const changed = git(root, [
    "diff",
    "--name-only",
    "--no-renames",
    "--relative",
    "-z",
    commit,
    "--",
  ]);
  const untracked = git(root, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
  ]);
  if (changed === null || untracked === null) return null;
  const record = `${RECORD_DIR}/`;
  return [...new Set([...items(changed), ...items(untracked)])]
    .filter((path) => path !== RECORD_DIR && !path.startsWith(record))
    .sort();
}

// git이 추적하는 파일과 추적하지 않는 새 파일이다. 무시하는 파일은 뺀다. 경로는 root에서 본 상대 경로다.
export function listFiles(root: string): string[] | null {
  const listed = git(root, [
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
  ]);
  return listed === null ? null : [...new Set(items(listed))].sort();
}

// commit 이후에 path에 더하거나 고친 줄이다. 커밋하지 않은 변경도 넣는다.
// git이 추적하지 않는 새 파일이거나 git을 실행할 수 없으면 null이다. 부르는 쪽이 파일 전체를 읽는다.
export function addedLines(
  root: string,
  commit: string,
  path: string,
): string | null {
  const diff = git(root, [
    "--literal-pathspecs",
    "diff",
    "--unified=0",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--no-renames",
    "--relative",
    commit,
    "--",
    path,
  ]);
  if (diff === null || diff === "") return null;
  const lines = diff.split("\n");
  const first = lines.findIndex((line) => line.startsWith("@@"));
  if (first === -1) return "";
  return lines
    .slice(first)
    .filter((line) => line.startsWith("+"))
    .map((line) => line.slice(1))
    .join("\n");
}

// commit에 있던 path의 내용이다. path는 root에서 본 상대 경로다. 그 커밋에 파일이 없거나 git을 실행할 수 없으면 null이다.
export function fileAt(
  root: string,
  commit: string,
  path: string,
): string | null {
  return git(root, ["show", `${commit}:./${path}`]);
}

type Commit = { id: string; short: string; email: string; title: string };

// from 뒤에 to까지 기본 브랜치에 차례로 쌓인 커밋이다. 병합 커밋은 하나로 센다. 오래된 것이 앞에 온다.
// path를 주면 그 경로를 바꾼 커밋만 준다.
function commitsBetween(
  root: string,
  from: string,
  to: string,
  path?: string,
): Commit[] | null {
  const output = git(root, [
    "log",
    "-z",
    "--first-parent",
    "--reverse",
    "--no-show-signature",
    "--format=%H%n%h%n%ce%n%s",
    `${from}..${to}`,
    "--",
    ...(path === undefined ? [] : [path]),
  ]);
  if (output === null) return null;
  return items(output).map((entry) => {
    const [id = "", short = "", email = "", ...title] = entry.split("\n");
    return { id, short, email, title: title.join(" ") };
  });
}

// 이 저장소에서 커밋할 때 쓰는 이메일 주소다. git이 정하지 못하면 null이다.
function committerEmail(root: string): string | null {
  const identity = git(root, ["var", "GIT_COMMITTER_IDENT"]);
  return identity?.match(/<([^<>]*)>/)?.[1] ?? null;
}

// start에 point까지의 변경을 더한 상태다. start가 point의 조상이면 point 자신이다.
// 갈라졌으면 둘을 병합한 트리다. 충돌하거나 git이 이 명령을 모르면(2.38 미만) null이다.
function combine(root: string, start: string, point: string): string | null {
  if (git(root, ["merge-base", "--is-ancestor", start, point]) !== null) {
    return point;
  }
  const tree = git(root, ["merge-tree", "--write-tree", start, point]);
  return tree?.trim() || null;
}

// 작업을 시작한 뒤에 기본 브랜치에서 받아 와서 이 작업의 변경에서 뺀 커밋이다. 새 것부터 준다.
export type MergedCommits = { commits: string[]; omitted: number };

export type WorkBase = { point: string | null; merged: MergedCommits | null };

const bases = new WeakMap<WorkState, WorkBase>();

function findBase(root: string, start: string, work: string): WorkBase {
  const unmoved = { point: start, merged: { commits: [], omitted: 0 } };
  let meeting: string | null = null;
  for (const branch of DEFAULT_BRANCHES) {
    meeting ??= git(root, ["merge-base", "HEAD", branch])?.trim() || null;
  }
  if (meeting === null) return unmoved;
  const incoming = commitsBetween(root, start, meeting);
  if (incoming === null || incoming.length === 0) return unmoved;
  const documented = commitsBetween(
    root,
    start,
    meeting,
    `${WORK_DOCS_DIR}/${work}`,
  );
  const email = committerEmail(root);
  if (documented === null || email === null) return unmoved;
  const own = new Set(documented.map((commit) => commit.id));
  const first = incoming.findIndex(
    (commit) => commit.email === email || own.has(commit.id),
  );
  const others = first === -1 ? incoming : incoming.slice(0, first);
  const last = others.at(-1);
  const point = last === undefined ? null : combine(root, start, last.id);
  if (point === null) return unmoved;
  return {
    point,
    merged: {
      commits: others
        .slice(-MERGED_LIST_LIMIT)
        .reverse()
        .map((commit) => `${commit.short} ${commit.title}`),
      omitted: Math.max(0, others.length - MERGED_LIST_LIMIT),
    },
  };
}

// 이 작업의 변경을 계산할 때 비교하는 기준이다. 작업을 시작한 커밋에, 그 뒤 기본 브랜치에서 받아 온 다른 작업의 커밋을 더한 상태다.
// 이 작업의 것일 수 있는 커밋이 나오면 그 앞까지만 더한다. 이 저장소의 사용자가 직접 커밋한 것과 이 작업의 문서를 바꾼 것이다.
// 확실하지 않으면 시작 커밋을 그대로 쓴다. 이 작업의 변경을 빠뜨리는 것보다 남의 변경을 더 세는 쪽이 낫다.
export function workBase(root: string, state: WorkState): WorkBase {
  if (state.base === null) return { point: null, merged: null };
  const known = bases.get(state);
  if (known !== undefined) return known;
  const found = findBase(root, state.base, state.id);
  bases.set(state, found);
  return found;
}

export type WorkChanges = {
  changedFiles: string[] | null;
  changedBeforeStart: string[] | null;
};

// dirty는 작업을 시작할 때 이미 바뀌어 있던 파일이다. 그 파일은 changedFiles에서 빼고,
// 지금도 바뀐 상태인 것만 changedBeforeStart에 넣는다. excluded의 파일은 두 목록에서 모두 뺀다.
export function workChanges(
  root: string,
  base: string | null,
  dirty: string[],
  excluded: string[],
): WorkChanges {
  const changed = base === null ? null : changesSince(root, base);
  if (changed === null) return { changedFiles: null, changedBeforeStart: null };
  const skipped = new Set(excluded);
  const current = changed.filter((path) => !skipped.has(path));
  const before = new Set(dirty);
  return {
    changedFiles: current.filter((path) => !before.has(path)),
    changedBeforeStart: current.filter((path) => before.has(path)),
  };
}
