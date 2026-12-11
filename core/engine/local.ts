import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord, isStringArray } from "./errors.ts";
import { RECORD_DIR } from "./record.ts";

const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;

export type Session = {
  session: string;
  firstSeenAt: string;
  works: string[];
  blockedAt: string | null;
};

function localDir(root: string): string {
  return join(root, RECORD_DIR, "local");
}

function sessionFile(root: string, session: string): string {
  return join(localDir(root), "sessions", `${session}.json`);
}

export function ensureLocalDir(root: string): string {
  const dir = localDir(root);
  const ignore = join(dir, ".gitignore");
  mkdirSync(dir, { recursive: true });
  if (!existsSync(ignore)) writeFileSync(ignore, "*\n");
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
  return { session, firstSeenAt: data.firstSeenAt, works, blockedAt };
}

export function writeSession(root: string, session: Session): void {
  ensureLocalDir(root);
  const file = sessionFile(root, session.session);
  mkdirSync(join(localDir(root), "sessions"), { recursive: true });
  writeFileSync(file, `${JSON.stringify(session, null, 2)}\n`);
}
