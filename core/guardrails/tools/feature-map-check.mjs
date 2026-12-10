import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { COMMANDS } from "./agent-app/command-list.mjs";

const REQUIRED = ["무엇을 하나", "가는 길", "CLI로 조작", "완료 증거", "알려진 함정"];

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { json: { type: "boolean" }, help: { type: "boolean", short: "h" } },
});

if (values.help) {
  process.stdout.write(`사용법: node tools/feature-map-check.mjs [기능 지도 폴더=docs/features] [--json]

기능 지도 파일마다 다음을 검사한다.
  - 제목(# ...)이 있다
  - 필수 섹션이 있고 비어 있지 않다: ${REQUIRED.join(", ")}
  - "CLI로 조작"의 명령이 agent-app에 있는 명령이다
  - "관련 코드"에 적은 파일이 실제로 있다
`);
  process.exit(0);
}

const dir = positionals[0] ?? "docs/features";
if (!existsSync(dir)) {
  process.stdout.write(`기능 지도 폴더가 없다: ${dir}\n다음 행동: docs/features/_template.md를 복사해 첫 기능을 적어라.\n`);
  process.exit(1);
}

const sections = (text) => {
  const result = new Map();
  const parts = text.split(/^##\s+/m).slice(1);
  for (const part of parts) {
    const [heading, ...body] = part.split("\n");
    result.set(heading.trim(), body.join("\n").trim());
  }
  return result;
};

const problems = [];
const files = (await readdir(dir)).filter((f) => f.endsWith(".md") && !f.startsWith("_") && f !== "README.md").sort();

for (const file of files) {
  const location = path.join(dir, file);
  const text = await readFile(location, "utf8");
  const report = (problem, next) => problems.push({ file: location, problem, next });
  if (!/^#\s+\S/m.test(text)) report("제목(# 기능 이름)이 없다.", "파일 첫 줄에 # 기능 이름을 적어라.");
  const found = sections(text);
  for (const name of REQUIRED) {
    if (!found.has(name)) report(`"${name}" 섹션이 없다.`, `_template.md처럼 ## ${name} 섹션을 추가하라.`);
    else if (!found.get(name)) report(`"${name}" 섹션이 비어 있다.`, "직접 앱을 조작해 보고 내용을 채워라.");
  }
  for (const line of (found.get("CLI로 조작") ?? "").split("\n")) {
    const match = line.match(/npm run app --\s+(\S+)/);
    if (match && !COMMANDS[match[1]]) {
      report(`알 수 없는 CLI 명령: ${match[1]}`, `가능한 명령: ${Object.keys(COMMANDS).join(", ")}`);
    }
  }
  for (const [, codePath] of (found.get("관련 코드") ?? "").matchAll(/`([^`]+)`/g)) {
    if (!existsSync(codePath)) report(`관련 코드 파일이 없다: ${codePath}`, "파일이 옮겨졌다면 새 경로로 고치고, 기능이 사라졌다면 이 지도 파일을 지워라.");
  }
}

if (values.json) {
  process.stdout.write(`${JSON.stringify({ ok: problems.length === 0, files: files.length, problems }, null, 2)}\n`);
} else {
  for (const p of problems) process.stdout.write(`${p.file}: ${p.problem}\n    다음 행동: ${p.next}\n`);
  process.stdout.write(`기능 지도 ${files.length}개 검사, 문제 ${problems.length}건\n`);
}
process.exit(problems.length === 0 ? 0 : 1);
