import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { isRecord } from "./errors.ts";

// Claude Code는 사람이 입력하지 않은 글에도 UserPromptSubmit 훅을 실행한다.
// 백그라운드 작업의 완료 알림(<task-notification>)은 2.1.345에서 실측했다.
// 다른 요소와 두 문장은 AI-DLC(awslabs/aidlc-workflows 75b5863)의 실측에서 가져왔다.
// 사람이 친 글이 태그로 시작하면 그 입력도 세지 않는다. 사용자가 다시 입력하면 된다.
const HOST_ELEMENT = /^<[A-Za-z][\w-]*[\s>/]/;
const HOST_SENTENCES = [
  /^Another Claude session sent a message:/,
  /^The app was quit while you were working\./,
  /^(?:Background|Task) \(from the session that started this one\):/,
];
const HOST_TURN_ORIGINS = ["task_notification", "scheduled"];
const TRANSCRIPT_TAIL_BYTES = 2 * 1024 * 1024;

export type TranscriptOrigin = "typed" | "host" | "unmarked";

export function isHostPrompt(prompt: string): boolean {
  const text = prompt.trimStart();
  return (
    HOST_ELEMENT.test(text) ||
    HOST_SENTENCES.some((pattern) => pattern.test(text))
  );
}

function readTail(path: string): string | null {
  let file: number | null = null;
  try {
    file = openSync(path, "r");
    const size = fstatSync(file).size;
    const start = Math.max(0, size - TRANSCRIPT_TAIL_BYTES);
    const buffer = Buffer.alloc(size - start);
    readSync(file, buffer, 0, buffer.length, start);
    return buffer.toString("utf8");
  } catch {
    return null;
  } finally {
    if (file !== null) closeSync(file);
  }
}

// 대화 기록의 입력 행에는 그 턴을 누가 시작했는지가 적힌다.
// 2.1.345의 대화형 세션에서 본 값: 사람이 친 글은 promptSource "typed"와 origin.kind "human".
// 예약된 실행의 값("scheduled")은 AI-DLC의 실측에서 가져왔고 여기서는 확인하지 못했다.
// 행을 찾지 못하거나 표시가 없으면 "unmarked"다. 이때는 훅의 기록만 근거가 된다.
export function transcriptOrigin(
  path: unknown,
  promptId: string,
): TranscriptOrigin {
  if (typeof path !== "string" || !path.endsWith(".jsonl")) return "unmarked";
  const text = readTail(path);
  if (text === null) return "unmarked";
  let found: TranscriptOrigin = "unmarked";
  for (const line of text.split("\n")) {
    if (!line.includes(promptId)) continue;
    let row: unknown;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(row) || row.type !== "user" || row.promptId !== promptId) {
      continue;
    }
    if (row.isMeta === true || row.isCompactSummary === true) continue;
    const kind = isRecord(row.origin) ? row.origin.kind : undefined;
    const turn = row.turnOrigin;
    const startedByHost =
      row.promptSource === "system" ||
      (typeof turn === "string" && HOST_TURN_ORIGINS.includes(turn)) ||
      (typeof kind === "string" && kind !== "human");
    if (startedByHost) return "host";
    if (row.promptSource === "typed" || kind === "human" || turn === "human") {
      found = "typed";
    }
  }
  return found;
}
