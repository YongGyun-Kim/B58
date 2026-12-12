import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord, isStringArray } from "./errors.ts";
import type { DocumentRef } from "./record.ts";

export const WORK_DOCS_DIR = "docs/work";

const GLOSSARY_FILE = "docs/glossary.yaml";
const SECTIONS = ["목적", "용어", "요구사항", "범위 밖", "가정", "미정"];
const FUNCTIONAL = "기능 요구사항";
const NON_FUNCTIONAL = "비기능 요구사항";
const METHODS = ["자동 테스트", "시연", "검사", "분석"];
const PRIORITIES = ["필수", "선택"];
const BLOCK_FIELDS: Record<string, { kind: string; fields: string[] }> = {
  CN: {
    kind: "제약",
    fields: ["종류", "내용", "출처", "근거", "판정 방법", "우선순위"],
  },
  ET: {
    kind: "기타",
    fields: ["종류", "문장", "근거", "예시", "판정 방법", "우선순위"],
  },
};
const OPEN_ITEM_FIELDS = [
  "임시값",
  "해결 방법",
  "담당",
  "기한",
  "영향받는 요구사항",
];
const MINIMUM_CRITERIA = 2;
const MAXIMUM_CRITERIA = 6;
const MINIMUM_OTHER_EXAMPLES = 2;

const HEADING = /^(#{1,6})\s+(.+?)\s*$/;
const FENCE = /^\s*(```|~~~)/;
const TOP_ITEM = /^-\s+(.*)$/;
const NESTED_ITEM = /^\s{2,}-\s+(.*)$/;
const FIELD = /^([^:：]+?)\s*[:：]\s*(.*)$/;
const NUMBERED = /^([A-Z]+\d+)\.\s+(.+)$/;
const BLOCK_TITLE = /^(CN|ET)\d+$/;
const STORY_TITLE = /^US(\d+)\.(\d+)$/;
const CRITERION_TITLE = /^AC(\d+)\.(\d+)\.(\d+)$/;
const REQUIREMENT_ID = /(?<![A-Za-z-])(?:NFR|FR|CN|ET)\d+/g;
const STORY_REQUIREMENT_ID = /(?<![A-Za-z-])(?:NFR|FR)\d+/g;
const RANGE_WORD = /이상|이하|초과|미만/;
const DIGIT = /\d/;
const EMPTY_MARK = /^(?:-\s+)?없음\.?$/;
const STEP = /^(Given|When|Then)\s+(.+)$/;

const SENTENCE_RULES: { rule: string; pattern: RegExp; message: string }[] = [
  {
    rule: "V1",
    pattern: /(?:지원|처리|관리|제공)(?:한다|하지 않는다)/,
    message:
      "동작이 드러나지 않는 서술어다. 시스템이 실제로 하는 동작으로 바꾼다. 예: 저장한다, 표시한다, 전송한다.",
  },
  {
    rule: "V2",
    pattern: /도록\s*한다|[이가]\s*가능하다/,
    message: '"~하도록 한다"와 "~가 가능하다"를 쓰지 않는다. "~한다"로 쓴다.',
  },
  {
    rule: "V3",
    pattern: /야\s*한다/,
    message: '"~해야 한다"를 쓰지 않는다. "~한다"로 쓴다.',
  },
  {
    rule: "V5",
    pattern: /수\s*있다/,
    message:
      '"~할 수 있다"를 쓰지 않는다. 사용자의 행위를 조건으로 쓰고 시스템의 동작을 쓴다. 예: "운영자가 등록을 요청하면, 시스템은 매체를 저장한다."',
  },
  {
    rule: "N2",
    pattern: /(?:^|[\s(,])(?:이것|그것|해당|위의|그)(?=\s)/,
    message: "대명사와 지시어를 쓰지 않는다. 가리키는 대상의 이름을 다시 쓴다.",
  },
  {
    rule: "N3",
    pattern: /\s등(?:을|이|의|으로|에|과|도)?(?=$|[\s.,)])/,
    message: '"등"으로 끝내지 않는다. 전부 나열하거나 포함 기준을 쓴다.',
  },
  {
    rule: "A1",
    pattern:
      /(?:^|[\s(,])(?:빠른|빠르게|충분한|적절한|쉬운|큰|많은|좋은|좋지 않은|최근|최근에|최근의|자주|즉시|자동으로|가능한 한)(?=$|[\s.,)])/,
    message:
      "정도를 나타내는 말은 수치와 단위로 바꾼다. 바꿀 수 없으면 인수 기준의 예시로 판정 기준을 준다.",
  },
  {
    rule: "A2",
    pattern: /\d\S*부터\s.*\d\S*까지|\d\S*\s*정도|(?:^|\s)약\s*\d|\d\S*\s*내외/,
    message:
      '범위는 이상, 이하, 초과, 미만으로 쓴다. "~부터 ~까지", "~정도", "약", "~내외"를 쓰지 않는다.',
  },
  {
    rule: "C1",
    pattern: /및\/또는|(?:^|\s)또는(?=\s)|거나(?=[\s,])/,
    message:
      '"및/또는", "또는", "~거나"를 쓰지 않는다. "A, B 중 하나"나 "A, B 모두"로 쓰거나 문장을 나눈다.',
  },
];

const NOT_CHECKED = [
  "금지 표현은 요구사항 문장과 Given, When, Then 줄에서만 찾는다. 용어, 범위 밖, 가정, 미정 섹션과 스토리 문장에서는 찾지 않는다.",
  "용어집에 없는 명사가 있는지는 검사하지 않는다. 형태소 분석이 필요하다. 용어집의 쓰지 않는 말만 찾는다.",
  "범위 표현 중 부터와 까지는 양쪽에 수치가 있을 때만 찾는다.",
  "수치가 있는 요구사항에 경계값을 쓴 인수 기준이 있는지는 검사하지 않는다. 사람이나 모델이 판단한다.",
  "문장 규칙 S1, S2, S3, S4, S6, V4, N4, A3, C2, C3, C4는 검사하지 않는다. 사람이나 모델이 판단한다.",
  "여러 독자의 해석이 같은지는 검사하지 않는다.",
];

export type Problem = {
  file: string;
  line: number;
  rule: string;
  message: string;
};

export type SpecResult = {
  documents: DocumentRef[];
  problems: Problem[];
  notChecked: string[];
};

type Line = { number: number; text: string };
type Section = { title: string; line: number; body: Line[] };
type Field = { value: string; line: number; items: Line[] };
type Report = (line: number, rule: string, message: string) => void;
type Avoided = { word: string; term: string; pattern: RegExp };
type Sentence = { line: number; text: string };

export function documentPaths(work: string): {
  requirements: string;
  stories: string;
} {
  const dir = `${WORK_DOCS_DIR}/${work}`;
  return {
    requirements: `${dir}/requirements.md`,
    stories: `${dir}/stories.md`,
  };
}

export function hashDocuments(root: string, work: string): DocumentRef[] {
  return Object.values(documentPaths(work))
    .filter((path) => existsSync(join(root, path)))
    .map((path) => ({
      path,
      sha256: createHash("sha256")
        .update(readFileSync(join(root, path)))
        .digest("hex"),
    }));
}

export function sameDocuments(a: DocumentRef[], b: DocumentRef[]): boolean {
  const key = (documents: DocumentRef[]) =>
    documents
      .map((document) => `${document.path}:${document.sha256}`)
      .sort()
      .join("\n");
  return a.length > 0 && key(a) === key(b);
}

function readLines(file: string): Line[] {
  const lines: Line[] = [];
  let fenced = false;
  readFileSync(file, "utf8")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .forEach((text, index) => {
      if (FENCE.test(text)) {
        fenced = !fenced;
        return;
      }
      if (!fenced) lines.push({ number: index + 1, text });
    });
  return lines;
}

function headingOf(line: Line): { level: number; title: string } | null {
  const match = HEADING.exec(line.text);
  if (match === null) return null;
  return { level: (match[1] ?? "").length, title: match[2] ?? "" };
}

function split(
  lines: Line[],
  level: number,
): { head: Line[]; sections: Section[] } {
  const head: Line[] = [];
  const sections: Section[] = [];
  for (const line of lines) {
    const heading = headingOf(line);
    if (heading !== null && heading.level === level) {
      sections.push({ title: heading.title, line: line.number, body: [] });
      continue;
    }
    const current = sections.at(-1);
    (current === undefined ? head : current.body).push(line);
  }
  return { head, sections };
}

function isBlank(lines: Line[]): boolean {
  return lines.every((line) => line.text.trim() === "");
}

function topItems(lines: Line[]): Line[] {
  return lines.flatMap((line) => {
    const match = TOP_ITEM.exec(line.text);
    return match === null
      ? []
      : [{ number: line.number, text: match[1] ?? "" }];
  });
}

function parseFields(lines: Line[]): Map<string, Field> {
  const fields = new Map<string, Field>();
  let last: Field | null = null;
  for (const line of lines) {
    const top = TOP_ITEM.exec(line.text);
    const nested = NESTED_ITEM.exec(line.text);
    if (top !== null) {
      const field = FIELD.exec(top[1] ?? "");
      last = null;
      if (field === null) continue;
      last = { value: (field[2] ?? "").trim(), line: line.number, items: [] };
      fields.set((field[1] ?? "").trim(), last);
    } else if (nested !== null && last !== null) {
      last.items.push({ number: line.number, text: (nested[1] ?? "").trim() });
    }
  }
  return fields;
}

function isFilled(field: Field | undefined): field is Field {
  return field !== undefined && (field.value !== "" || field.items.length > 0);
}

function loadAvoided(root: string, problems: Problem[]): Avoided[] {
  const file = join(root, GLOSSARY_FILE);
  if (!existsSync(file)) return [];
  let data: unknown;
  try {
    data = Bun.YAML.parse(readFileSync(file, "utf8"));
  } catch {
    problems.push({
      file: GLOSSARY_FILE,
      line: 1,
      rule: "용어",
      message: "용어집을 YAML로 읽을 수 없다. 용어집 파일의 문법을 고친다.",
    });
    return [];
  }
  if (!isRecord(data)) return [];
  return Object.entries(data).flatMap(([term, entry]) => {
    const words = isRecord(entry) ? entry["쓰지 않는 말"] : undefined;
    if (!isStringArray(words)) return [];
    return words
      .filter((word) => word.trim() !== "")
      .map((word) => ({
        word,
        term,
        pattern: new RegExp(
          `(?<![가-힣A-Za-z])${word.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
        ),
      }));
  });
}

function lint(sentences: Sentence[], avoided: Avoided[], report: Report): void {
  for (const { line, text } of sentences) {
    for (const { rule, pattern, message } of SENTENCE_RULES) {
      const found = pattern.exec(text);
      if (found !== null) {
        report(line, rule, `"${found[0].trim()}": ${message}`);
      }
    }
    for (const { word, term, pattern } of avoided) {
      if (pattern.test(text)) {
        report(
          line,
          "용어",
          `용어집에서 쓰지 않기로 한 말이다: "${word}". 대신 쓸 용어: ${term}`,
        );
      }
    }
  }
}

function reportDuplicates(
  ids: { id: string; line: number }[],
  report: Report,
): void {
  const seen = new Set<string>();
  for (const { id, line } of ids) {
    if (seen.has(id)) {
      report(
        line,
        "ID",
        `같은 ID가 두 번 나온다: ${id}. ID는 문서 안에서 한 번만 쓴다. 뒤의 것에 새 번호를 붙인다.`,
      );
    }
    seen.add(id);
  }
}

function checkChoice(
  field: Field | undefined,
  name: string,
  choices: string[],
  report: Report,
): void {
  if (
    field !== undefined &&
    field.value !== "" &&
    !choices.includes(field.value)
  ) {
    report(
      field.line,
      "블록",
      `"${name}"의 값은 ${choices.join(", ")} 중 하나다.`,
    );
  }
}

function checkNumberedList(
  section: Section,
  prefix: string,
  example: string,
  report: Report,
): { id: string; line: number; text: string }[] {
  const found: { id: string; line: number; text: string }[] = [];
  for (const item of topItems(section.body)) {
    if (EMPTY_MARK.test(item.text)) continue;
    const match = NUMBERED.exec(item.text);
    const id = match?.[1] ?? "";
    if (match === null || id.replace(/\d+$/, "") !== prefix) {
      report(
        item.number,
        "형식",
        `"${section.title}"의 항목은 "${example}" 형식으로 한 줄에 하나씩 쓴다.`,
      );
      continue;
    }
    found.push({ id, line: item.number, text: match[2] ?? "" });
  }
  return found;
}

function checkBlock(section: Section, sentences: Sentence[], report: Report) {
  const prefix = section.title.replace(/\d+$/, "");
  const rule = BLOCK_FIELDS[prefix];
  if (rule === undefined) return;
  const fields = parseFields(section.body);
  for (const name of rule.fields) {
    if (!isFilled(fields.get(name))) {
      report(
        section.line,
        "블록",
        `${section.title}에 "${name}" 칸이 없거나 비어 있다. "- ${name}: 값" 형식으로 쓴다.`,
      );
    }
  }
  const kind = fields.get("종류");
  if (kind !== undefined && kind.value !== "" && kind.value !== rule.kind) {
    report(kind.line, "블록", `${section.title}의 종류는 "${rule.kind}"다.`);
  }
  checkChoice(fields.get("판정 방법"), "판정 방법", METHODS, report);
  checkChoice(fields.get("우선순위"), "우선순위", PRIORITIES, report);
  const body = fields.get(prefix === "CN" ? "내용" : "문장");
  const examples = fields.get("예시");
  if (body !== undefined && body.value !== "") {
    sentences.push({ line: body.line, text: body.value });
  }
  if (
    prefix === "ET" &&
    (examples?.items.length ?? 0) < MINIMUM_OTHER_EXAMPLES
  ) {
    report(
      examples?.line ?? section.line,
      "블록",
      `${section.title}에는 예시를 ${MINIMUM_OTHER_EXAMPLES}개 이상 쓴다. "- 예시:" 아래에 한 줄에 하나씩 쓴다.`,
    );
  }
  if (prefix === "CN" && DIGIT.test(body?.value ?? "") && !isFilled(examples)) {
    report(
      section.line,
      "블록",
      `${section.title}에 수치가 있다. 경계값을 쓴 예시를 "- 예시:" 칸에 쓴다.`,
    );
  }
}

function checkAssumptions(section: Section, report: Report) {
  const items = checkNumberedList(
    section,
    "A",
    "- A1. [가정 내용]. 이유: [이유]. 작성: 에이전트. 상태: 미확인",
    report,
  );
  for (const item of items) {
    const complete =
      /이유\s*[:：]/.test(item.text) &&
      /작성\s*[:：]\s*(?:사용자|에이전트)/.test(item.text) &&
      /상태\s*[:：]\s*(?:미확인|확인)/.test(item.text);
    if (!complete) {
      report(
        item.line,
        "형식",
        `${item.id}에 "이유:", "작성: 사용자 | 에이전트", "상태: 미확인 | 확인"을 모두 쓴다.`,
      );
    }
  }
  return items;
}

function checkOpenItems(
  section: Section,
  known: Set<string>,
  report: Report,
): { id: string; line: number }[] {
  const found: { id: string; line: number }[] = [];
  const groups: { head: Line; nested: Line[] }[] = [];
  for (const line of section.body) {
    const top = TOP_ITEM.exec(line.text);
    if (top !== null) {
      groups.push({
        head: { number: line.number, text: top[1] ?? "" },
        nested: [],
      });
    } else if (NESTED_ITEM.test(line.text)) {
      groups.at(-1)?.nested.push({
        number: line.number,
        text: line.text.replace(/^\s+/, ""),
      });
    }
  }
  for (const { head, nested } of groups) {
    if (EMPTY_MARK.test(head.text)) continue;
    const match = NUMBERED.exec(head.text);
    const id = match?.[1] ?? "";
    if (match === null || !/^T\d+$/.test(id)) {
      report(
        head.number,
        "형식",
        '"미정"의 항목은 "- T1. [결정할 내용]" 형식으로 쓰고, 그 아래에 임시값, 해결 방법, 담당, 기한, 영향받는 요구사항을 쓴다.',
      );
      continue;
    }
    found.push({ id, line: head.number });
    const fields = parseFields(nested);
    for (const name of OPEN_ITEM_FIELDS) {
      if (!isFilled(fields.get(name))) {
        report(
          head.number,
          "형식",
          `${id}에 "${name}" 칸이 없거나 비어 있다. 임시값이 없으면 "없음. 영향받는 요구사항을 구현하지 않는다"를 쓴다.`,
        );
      }
    }
    const affected = fields.get("영향받는 요구사항");
    for (const target of affected?.value.match(REQUIREMENT_ID) ?? []) {
      if (!known.has(target)) {
        report(
          affected?.line ?? head.number,
          "ID",
          `요구사항에 없는 ID를 가리킨다: ${target} (${id}).`,
        );
      }
    }
  }
  return found;
}

function checkRequirements(
  lines: Line[],
  avoided: Avoided[],
  report: Report,
): Set<string> {
  const covered = new Set<string>();
  const ids: { id: string; line: number }[] = [];
  const sentences: Sentence[] = [];
  const { head, sections } = split(lines, 2);
  const title = head.find((line) => headingOf(line)?.level === 1);
  if (title === undefined) {
    report(1, "섹션", '첫 줄에 "# [작업 제목]"을 쓴다.');
  }
  const byTitle = new Map<string, Section>();
  for (const section of sections) {
    if (!SECTIONS.includes(section.title)) {
      report(
        section.line,
        "섹션",
        `정해진 섹션이 아니다: "## ${section.title}". 내용을 ${SECTIONS.join(", ")} 중 맞는 섹션으로 옮긴다.`,
      );
    } else if (byTitle.has(section.title)) {
      report(
        section.line,
        "섹션",
        `섹션이 두 번 나온다: "## ${section.title}".`,
      );
    } else {
      byTitle.set(section.title, section);
    }
  }
  for (const name of SECTIONS) {
    const section = byTitle.get(name);
    if (section === undefined) {
      report(
        1,
        "섹션",
        `"## ${name}" 섹션이 없다. 섹션은 ${SECTIONS.join(", ")}의 순서로 모두 쓴다. 내용이 없으면 "없음"을 쓴다.`,
      );
    } else if (isBlank(section.body)) {
      report(
        section.line,
        "섹션",
        `"## ${name}" 섹션이 비어 있다. 내용이 없으면 "없음"을 쓴다.`,
      );
    }
  }
  const order = sections
    .map((section) => section.title)
    .filter((name) => SECTIONS.includes(name));
  const expected = SECTIONS.filter((name) => byTitle.has(name));
  const misplaced = [...new Set(order)].find(
    (name, index) => name !== expected[index],
  );
  if (misplaced !== undefined) {
    report(
      byTitle.get(misplaced)?.line ?? 1,
      "섹션",
      `섹션의 순서가 다르다. ${SECTIONS.join(", ")}의 순서로 쓴다.`,
    );
  }

  const requirements = byTitle.get("요구사항");
  if (requirements !== undefined) {
    const parts = split(requirements.body, 3).sections;
    const named = new Map(parts.map((part) => [part.title, part]));
    for (const name of [FUNCTIONAL, NON_FUNCTIONAL]) {
      if (!named.has(name)) {
        report(
          requirements.line,
          "섹션",
          `"### ${name}"이 없다. 항목이 없으면 제목 아래에 "없음"을 쓴다.`,
        );
      }
    }
    const functional = named.get(FUNCTIONAL);
    const nonFunctional = named.get(NON_FUNCTIONAL);
    const frs =
      functional === undefined
        ? []
        : checkNumberedList(
            functional,
            "FR",
            "- FR1. [조건], 시스템은 [대상]을 [동작]한다.",
            report,
          );
    const nfrs =
      nonFunctional === undefined
        ? []
        : checkNumberedList(
            nonFunctional,
            "NFR",
            "- NFR1. 시스템은 [기준 시점]부터 [수치와 범위 표현]에 [대상]을 [동작]한다.",
            report,
          );
    for (const item of [...frs, ...nfrs]) {
      ids.push(item);
      covered.add(item.id);
      sentences.push({ line: item.line, text: item.text });
      if (!item.text.includes("시스템은")) {
        report(
          item.line,
          "S5",
          `${item.id}의 주체가 시스템이 아니다. 사용자의 행위는 조건으로 쓰고 "시스템은 [대상]을 [동작]한다"로 쓴다.`,
        );
      }
    }
    for (const item of nfrs) {
      if (!DIGIT.test(item.text) || !RANGE_WORD.test(item.text)) {
        report(
          item.line,
          "NFR",
          `${item.id}에 수치와 범위 표현(이상, 이하, 초과, 미만)이 있어야 한다. 수치로 쓸 수 없으면 기능 요구사항으로 쓴다.`,
        );
      }
    }
    const blocks: Section[] = [];
    for (const part of parts) {
      if (part.title === FUNCTIONAL || part.title === NON_FUNCTIONAL) continue;
      if (!BLOCK_TITLE.test(part.title)) {
        report(
          part.line,
          "섹션",
          `정해진 제목이 아니다: "### ${part.title}". "요구사항" 아래에는 ${FUNCTIONAL}, ${NON_FUNCTIONAL}, CN1이나 ET1 같은 블록만 쓴다.`,
        );
        continue;
      }
      blocks.push(part);
      ids.push({ id: part.title, line: part.line });
      checkBlock(part, sentences, report);
    }
    if (frs.length + nfrs.length + blocks.length === 0) {
      report(
        requirements.line,
        "섹션",
        "요구사항이 하나도 없다. 기능 요구사항을 하나 이상 쓴다.",
      );
    }
  }

  const outOfScope = byTitle.get("범위 밖");
  if (outOfScope !== undefined && !isBlank(outOfScope.body)) {
    const items = topItems(outOfScope.body).filter(
      (item) => !EMPTY_MARK.test(item.text),
    );
    if (items.length === 0) {
      report(
        outOfScope.line,
        "섹션",
        '"범위 밖"에는 이 작업이 하지 않는 것을 목록으로 하나 이상 쓴다.',
      );
    }
  }
  const assumptions = byTitle.get("가정");
  if (assumptions !== undefined) {
    ids.push(...checkAssumptions(assumptions, report));
  }
  const openItems = byTitle.get("미정");
  if (openItems !== undefined) {
    const known = new Set(ids.map((item) => item.id));
    ids.push(...checkOpenItems(openItems, known, report));
  }
  reportDuplicates(ids, report);
  lint(sentences, avoided, report);
  return covered;
}

function checkCriterion(
  criterion: Section,
  story: RegExpExecArray,
  sentences: Sentence[],
  report: Report,
): void {
  const match = CRITERION_TITLE.exec(criterion.title);
  if (match === null) {
    report(
      criterion.line,
      "인수 기준",
      `인수 기준의 제목이 아니다: "### ${criterion.title}". "### AC${story[1]}.${story[2]}.1" 형식으로 쓴다.`,
    );
    return;
  }
  if (match[1] !== story[1] || match[2] !== story[2]) {
    report(
      criterion.line,
      "인수 기준",
      `인수 기준 ID의 앞 두 숫자가 스토리 ID와 다르다: ${criterion.title} (스토리 ${story[0]}).`,
    );
  }
  const counts: Record<string, number> = { Given: 0, When: 0, Then: 0 };
  let method: string | null = null;
  for (const item of topItems(criterion.body)) {
    const step = STEP.exec(item.text);
    const field = FIELD.exec(item.text);
    if (step !== null) {
      const name = step[1] ?? "";
      counts[name] = (counts[name] ?? 0) + 1;
      sentences.push({ line: item.number, text: step[2] ?? "" });
    } else if (field !== null && (field[1] ?? "").trim() === "판정 방법") {
      method = (field[2] ?? "").trim();
    } else {
      report(
        item.number,
        "인수 기준",
        `${criterion.title}에는 Given, When, Then, 판정 방법 줄만 쓴다.`,
      );
    }
  }
  const missing = Object.entries(counts)
    .filter(([, count]) => count === 0)
    .map(([name]) => name);
  if (missing.length > 0) {
    report(
      criterion.line,
      "인수 기준",
      `${criterion.title}에 ${missing.join(", ")} 줄이 없다. "- Given [처음 상태]", "- When [사건]", "- Then [관찰할 수 있는 결과]"를 쓴다.`,
    );
  }
  if (method === null || !METHODS.includes(method)) {
    report(
      criterion.line,
      "인수 기준",
      `${criterion.title}의 "- 판정 방법:"에 ${METHODS.join(", ")} 중 하나를 쓴다.`,
    );
  }
}

function checkStories(
  lines: Line[],
  requirements: Set<string> | null,
  avoided: Avoided[],
  report: Report,
): void {
  const ids: { id: string; line: number }[] = [];
  const sentences: Sentence[] = [];
  const referenced = new Set<string>();
  const { head, sections } = split(lines, 2);
  if (!head.some((line) => headingOf(line)?.level === 1)) {
    report(1, "섹션", '첫 줄에 "# [작업 제목] 스토리"를 쓴다.');
  }
  for (const section of sections) {
    const story = STORY_TITLE.exec(section.title);
    if (story === null) {
      report(
        section.line,
        "스토리",
        `스토리의 제목이 아니다: "## ${section.title}". "## US1.1" 형식으로 쓴다.`,
      );
      continue;
    }
    ids.push({ id: section.title, line: section.line });
    const parts = split(section.body, 3);
    const fields = parseFields(parts.head);
    for (const name of ["요구사항", "스토리", "우선순위"]) {
      if (!isFilled(fields.get(name))) {
        report(
          section.line,
          "스토리",
          `${section.title}에 "- ${name}:" 줄이 없거나 비어 있다.`,
        );
      }
    }
    const sentence = fields.get("스토리");
    if (
      sentence !== undefined &&
      sentence.value !== "" &&
      !(sentence.value.includes("로서") && sentence.value.includes("그래야"))
    ) {
      report(
        sentence.line,
        "스토리",
        `${section.title}의 스토리는 "[역할]로서, [목표]를 원한다. 그래야 [이익]." 형식으로 쓴다.`,
      );
    }
    checkChoice(fields.get("우선순위"), "우선순위", PRIORITIES, report);
    const targets = fields.get("요구사항");
    const named = targets?.value.match(STORY_REQUIREMENT_ID) ?? [];
    if (targets !== undefined && targets.value !== "" && named.length === 0) {
      report(
        targets.line,
        "스토리",
        `${section.title}의 "요구사항" 줄에 FR이나 NFR의 ID가 없다.`,
      );
    }
    for (const id of named) {
      referenced.add(id);
      if (requirements !== null && !requirements.has(id)) {
        report(
          targets?.line ?? section.line,
          "스토리",
          `요구사항 문서에 없는 ID를 가리킨다: ${id} (${section.title}). 요구사항을 먼저 더하거나 ID를 고친다.`,
        );
      }
    }
    const count = parts.sections.length;
    if (count < MINIMUM_CRITERIA || count > MAXIMUM_CRITERIA) {
      report(
        section.line,
        "인수 기준",
        `${section.title}의 인수 기준이 ${count}개다. ${MINIMUM_CRITERIA}개 이상 ${MAXIMUM_CRITERIA}개 이하로 쓴다. 정상 상황과 예외 또는 경계 상황을 각각 하나 이상 쓴다.`,
      );
    }
    for (const criterion of parts.sections) {
      ids.push({ id: criterion.title, line: criterion.line });
      checkCriterion(criterion, story, sentences, report);
    }
  }
  for (const id of requirements ?? []) {
    if (!referenced.has(id)) {
      report(
        1,
        "스토리",
        `다루는 스토리가 없는 요구사항이다: ${id}. 스토리의 "요구사항" 줄에 넣거나 스토리를 더한다.`,
      );
    }
  }
  reportDuplicates(ids, report);
  lint(sentences, avoided, report);
}

export function checkSpec(root: string, work: string): SpecResult {
  const paths = documentPaths(work);
  const problems: Problem[] = [];
  const reporter =
    (file: string): Report =>
    (line, rule, message) => {
      problems.push({ file, line, rule, message });
    };
  const missing = (file: string, kind: string) => {
    reporter(file)(1, "파일", `${kind}가 없다. 이 경로에 ${kind}를 쓴다.`);
  };
  const avoided = loadAvoided(root, problems);
  let requirements: Set<string> | null = null;
  if (existsSync(join(root, paths.requirements))) {
    requirements = checkRequirements(
      readLines(join(root, paths.requirements)),
      avoided,
      reporter(paths.requirements),
    );
  } else {
    missing(paths.requirements, "요구사항 문서");
  }
  if (existsSync(join(root, paths.stories))) {
    checkStories(
      readLines(join(root, paths.stories)),
      requirements,
      avoided,
      reporter(paths.stories),
    );
  } else {
    missing(paths.stories, "스토리 문서");
  }
  problems.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return {
    documents: hashDocuments(root, work),
    problems,
    notChecked: NOT_CHECKED,
  };
}
