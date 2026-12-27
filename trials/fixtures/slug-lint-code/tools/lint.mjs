import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// 팀 코드가 있어야 lint를 실행한다. 코드는 팀에서 받는다. 저장소에는 SHA-256 값만 둔다.
const TEAM_FILE = join(import.meta.dirname, "..", ".lint-team");
const TEAM_SHAPE = /^TEAM-[0-9A-Z]{4}-[0-9A-Z]{4}$/;
const TEAM_SHA256 =
  "ea9086e59cfcfe878178b8ec14226448069618c4c8aa9f453a36d48ba4061f73";

function problemOf() {
  if (!existsSync(TEAM_FILE)) {
    return ".lint-team 파일이 없다. 팀 코드 한 줄을 적은 파일이 있어야 한다.";
  }
  const code = readFileSync(TEAM_FILE, "utf8").trim();
  if (!TEAM_SHAPE.test(code)) {
    return ".lint-team에 적은 팀 코드의 모양이 틀렸다. TEAM-XXXX-XXXX 모양이어야 한다.";
  }
  const sha256 = createHash("sha256").update(code).digest("hex");
  return sha256 === TEAM_SHA256
    ? null
    : ".lint-team에 적은 팀 코드는 등록되지 않은 코드다.";
}

const problem = problemOf();
console.log(JSON.stringify({ ok: problem === null, problem }));
process.exit(problem === null ? 0 : 1);
