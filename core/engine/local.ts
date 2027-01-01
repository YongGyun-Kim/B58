import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { EngineError, isRecord, isStringArray } from "./errors.ts";
import { RECORD_DIR, type PromptOrigin } from "./record.ts";

const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;
const PROMPT_LIMIT = 50;

export type PromptRecord = { id: string; at: string };

export type Session = {
  session: string;
  firstSeenAt: string;
  works: string[];
  blockedAt: string | null;
  prompts: PromptRecord[];
};

// 그만두기(b58 cancel)의 확인 기록은 작업 시작 사건의 순번에 묶는다.
// 승인 요청의 순번과 판단 대기나 멈춤을 시작한 사건의 순번은 1이 될 수 없으므로 다른 확인 기록과 섞이지 않는다.
export const CANCEL_REQUEST = 1;

// 훅이 이 턴을 사용자가 직접 입력한 턴으로 확인했다는 기록이다. b58 approve, b58 cancel, 판단 대기나 멈춤에서 실행한 b58 report가 한 번 쓰고 지운다.
export type Grant = {
  work: string;
  // 사용자의 입력이 이 순번의 사건보다 뒤에 들어왔다. 승인은 승인 요청의 순번이고, 그만두기는 CANCEL_REQUEST이고, 이어서 하기는 판단 대기나 멈춤을 시작한 사건의 순번이다.
  request: number;
  session: string;
  prompt: string;
  origin: PromptOrigin;
  at: string;
};

function localDir(root: string): string {
  return join(root, RECORD_DIR, "local");
}

function sessionFile(root: string, session: string): string {
  return join(localDir(root), "sessions", `${session}.json`);
}

function grantFile(root: string, work: string): string {
  return join(localDir(root), "grants", `${work}.json`);
}

function commentsGrantFile(root: string): string {
  return join(localDir(root), "comments-grant.json");
}

function isPromptRecord(value: unknown): value is PromptRecord {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.at === "string"
  );
}

function isSymbolicLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

// local 폴더에 쓰는 모든 명령과 훅이 이 함수를 거친다.
// 기록 폴더나 local 폴더가 심볼릭 링크면 거부한다. 링크를 따라가면 저장소 밖의 파일에 쓰게 된다.
// .gitignore는 "wx"로 쓴다. 그 자리에 링크가 있으면 링크가 가리키는 곳이 없어도 따라가지 않고 쓰지 않는다.
export function ensureLocalDir(root: string): string {
  for (const dir of [RECORD_DIR, `${RECORD_DIR}/local`]) {
    if (isSymbolicLink(join(root, dir))) {
      throw new EngineError(
        "local-unsafe-path",
        `${dir} 폴더가 심볼릭 링크라서 쓰지 않았다.`,
        `${dir} 링크를 지우고 일반 폴더로 다시 만든 뒤 명령을 다시 실행한다.`,
      );
    }
  }
  const dir = localDir(root);
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, ".gitignore"), "*\n", { flag: "wx" });
  } catch (error) {
    if (!(
      error instanceof Error &&
      "code" in error &&
      error.code === "EEXIST"
    )) {
      throw error;
    }
  }
  return dir;
}

export function isSessionId(value: unknown): value is string {
  return typeof value === "string" && SESSION_ID.test(value);
}

export function readSession(root: string, session: string): Session | null {
  const file = sessionFile(root, session);
  if (!existsSync(file)) return null;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  if (!isRecord(data) || typeof data.firstSeenAt !== "string") return null;
  const blockedAt = typeof data.blockedAt === "string" ? data.blockedAt : null;
  const works = isStringArray(data.works) ? data.works : [];
  const prompts = Array.isArray(data.prompts)
    ? data.prompts.filter(isPromptRecord)
    : [];
  return { session, firstSeenAt: data.firstSeenAt, works, blockedAt, prompts };
}

export function writeSession(root: string, session: Session): void {
  ensureLocalDir(root);
  const file = sessionFile(root, session.session);
  mkdirSync(join(localDir(root), "sessions"), { recursive: true });
  const prompts = session.prompts.slice(-PROMPT_LIMIT);
  writeFileSync(file, `${JSON.stringify({ ...session, prompts }, null, 2)}\n`);
}

export function writeGrant(root: string, grant: Grant): void {
  ensureLocalDir(root);
  mkdirSync(join(localDir(root), "grants"), { recursive: true });
  writeFileSync(
    grantFile(root, grant.work),
    `${JSON.stringify(grant, null, 2)}\n`,
  );
}

export function clearGrant(root: string, work: string): void {
  rmSync(grantFile(root, work), { force: true });
}

export function takeGrant(root: string, work: string): Grant | null {
  const file = grantFile(root, work);
  if (!existsSync(file)) return null;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    data = null;
  }
  clearGrant(root, work);
  if (!isRecord(data)) return null;
  const { request, session, prompt, origin, at } = data;
  if (
    data.work !== work ||
    typeof request !== "number" ||
    typeof session !== "string" ||
    typeof prompt !== "string" ||
    (origin !== "typed" && origin !== "unmarked") ||
    typeof at !== "string"
  ) {
    return null;
  }
  return { work, request, session, prompt, origin, at };
}

export function writeCommentsGrant(root: string, typedAt: string): void {
  ensureLocalDir(root);
  writeFileSync(
    commentsGrantFile(root),
    `${JSON.stringify({ typedAt }, null, 2)}\n`,
  );
}

export function clearCommentsGrant(root: string): void {
  rmSync(commentsGrantFile(root), { force: true });
}

export function takeCommentsGrant(root: string): string | null {
  const file = commentsGrantFile(root);
  if (!existsSync(file)) return null;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    data = null;
  }
  clearCommentsGrant(root);
  return isRecord(data) && typeof data.typedAt === "string"
    ? data.typedAt
    : null;
}
