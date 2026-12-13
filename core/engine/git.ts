import { spawnSync } from "node:child_process";
import { RECORD_DIR } from "./record.ts";

const GIT_TIMEOUT_MS = 30_000;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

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

function paths(output: string): string[] {
  return output.split("\0").filter((path) => path !== "");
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
  return [...new Set([...paths(changed), ...paths(untracked)])]
    .filter((path) => path !== RECORD_DIR && !path.startsWith(record))
    .sort();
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
