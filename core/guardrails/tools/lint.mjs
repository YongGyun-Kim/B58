import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { ESLint } from "eslint";

const GUARD_RULE = "agent/no-guardrail-disable";
const BASELINE_FILE = ".lint-baseline.json";

const HELP = `사용법: node tools/lint.mjs [경로...] [옵션]

ESLint를 두 번 실행한다.
  1) 일반 검사
  2) 가드레일 검사: 인라인 eslint 주석을 무시하고 ${GUARD_RULE}만 다시 검사한다.
     그래서 /* eslint-disable */ 같은 주석으로 가드레일을 숨길 수 없다.

${BASELINE_FILE}이 있으면 래칫 모드로 동작한다.
  파일과 규칙별 위반 수가 기준선보다 늘어나면 실패한다. 줄어드는 것은 언제나 통과한다.
  기존 코드베이스에 규칙을 켤 때 쓴다. 새 위반은 막고, 옛 위반은 천천히 줄인다.

옵션:
  --update-baseline   현재 위반 수를 기준선으로 저장한다 (기존 값보다 늘어나는 항목은 --force가 있어야 저장)
  --force             --update-baseline에서 늘어난 항목도 저장한다
  --dry-run           --update-baseline이 쓸 내용을 보여 주기만 하고 파일은 쓰지 않는다
  --json              결과를 JSON으로 출력한다 (에이전트용)
  -h, --help          이 도움말
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "update-baseline": { type: "boolean" },
    force: { type: "boolean" },
    "dry-run": { type: "boolean" },
    json: { type: "boolean" },
    help: { type: "boolean", short: "h" },
  },
});

if (values.help) {
  process.stdout.write(HELP);
  process.exit(0);
}

const targets = positionals.length > 0 ? positionals : ["."];
const cwd = process.cwd();
const relative = (file) => path.relative(cwd, file).split(path.sep).join("/");

const normal = await new ESLint({ cwd, errorOnUnmatchedPattern: false }).lintFiles(targets);
const guard = await new ESLint({
  cwd,
  errorOnUnmatchedPattern: false,
  allowInlineConfig: false,
  ruleFilter: ({ ruleId }) => ruleId === GUARD_RULE,
}).lintFiles(targets);

const problems = [];
for (const [results, fromGuard] of [
  [normal, false],
  [guard, true],
]) {
  for (const result of results) {
    for (const message of result.messages) {
      if (fromGuard !== (message.ruleId === GUARD_RULE)) continue;
      problems.push({
        file: relative(result.filePath),
        line: message.line,
        column: message.column,
        rule: message.ruleId ?? "parse-error",
        severity: message.severity === 2 ? "error" : "warning",
        message: message.message,
      });
    }
  }
}

const countByKey = (list) => {
  const counts = {};
  for (const problem of list) {
    const key = `${problem.file}::${problem.rule}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
};

const readBaseline = async () => {
  try {
    return JSON.parse(await readFile(path.join(cwd, BASELINE_FILE), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error(`${BASELINE_FILE}을 읽지 못했다: ${error.message}. 다음 행동: 파일이 올바른 JSON인지 확인하거나, 지우고 --update-baseline으로 다시 만들어라.`);
  }
};

const current = countByKey(problems);
const baseline = await readBaseline();

if (values["update-baseline"]) {
  const next = { ...current };
  const grown = [];
  if (baseline) {
    for (const [key, count] of Object.entries(current)) {
      const before = baseline[key] ?? 0;
      if (count > before && !values.force) {
        grown.push({ key, before, after: count });
        if (before > 0) next[key] = before;
        else delete next[key];
      }
    }
  }
  const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)));
  const summary = { file: BASELINE_FILE, entries: Object.keys(sorted).length, refusedToGrow: grown, dryRun: Boolean(values["dry-run"]) };
  if (!values["dry-run"]) await writeFile(path.join(cwd, BASELINE_FILE), `${JSON.stringify(sorted, null, 2)}\n`);
  process.stdout.write(values.json ? `${JSON.stringify(summary)}\n` : `${values["dry-run"] ? "[dry-run] " : ""}${BASELINE_FILE}: 항목 ${summary.entries}개${grown.length ? `, 늘어난 ${grown.length}개 항목은 저장하지 않음 (--force로 강제)` : ""}\n`);
  process.exit(0);
}

let failing;
let improved = [];
let grown = [];
if (baseline) {
  const failingKeys = new Set(Object.keys(current).filter((key) => current[key] > (baseline[key] ?? 0)));
  grown = [...failingKeys].map((key) => {
    const [file, rule] = key.split("::");
    return { file, rule, before: baseline[key] ?? 0, after: current[key] };
  });
  failing = problems.filter((p) => failingKeys.has(`${p.file}::${p.rule}`));
  improved = Object.keys(baseline).filter((key) => (current[key] ?? 0) < baseline[key]);
} else {
  failing = problems.filter((p) => p.severity === "error");
}

const report = {
  mode: baseline ? "ratchet" : "strict",
  ok: failing.length === 0,
  grown,
  failing,
  warnings: baseline ? [] : problems.filter((p) => p.severity === "warning"),
  improved,
  next: failing.length
    ? "각 메시지의 '다음 행동'대로 근본 원인을 고쳐라. 규칙을 끄는 주석은 가드레일 검사에서 다시 잡힌다."
    : improved.length
      ? `위반이 줄었다. node tools/lint.mjs --update-baseline으로 기준선을 낮춰 두어라.`
      : null,
};

if (values.json) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} else {
  const lines = [];
  const print = (list, label) => {
    for (const p of list) lines.push(`${label} ${p.file}:${p.line}:${p.column} [${p.rule}]\n    ${p.message}`);
  };
  for (const g of grown) lines.push(`기준선 초과 ${g.file} [${g.rule}] ${g.before}개에서 ${g.after}개로 늘었다`);
  print(failing, baseline ? "  위반" : "오류");
  print(report.warnings, "경고");
  lines.push(
    `\n${report.mode === "ratchet" ? "래칫" : "엄격"} 모드: 실패 ${failing.length}건${report.warnings.length ? `, 경고 ${report.warnings.length}건` : ""}${improved.length ? `, 줄어든 항목 ${improved.length}개` : ""}`,
  );
  if (report.next) lines.push(`다음 행동: ${report.next}`);
  process.stdout.write(`${lines.join("\n")}\n`);
}
process.exit(report.ok ? 0 : 1);
