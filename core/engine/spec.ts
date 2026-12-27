import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord, isStringArray } from "./errors.ts";
import type { DocumentRef } from "./record.ts";

export const WORK_DOCS_DIR = "docs/work";
export const AUTOMATED_TEST = "자동 테스트";
export const EXECUTION_CHECK = "실행 확인";
export const USER_CHECK = "사용자 확인";
export const WEAK_BASIS = "시작값";

const GLOSSARY_FILE = "docs/glossary.yaml";
export const CHANGES_SECTION = "바뀌는 곳";
const SECTIONS = [
  "목적",
  "용어",
  "요구사항",
  "범위 밖",
  CHANGES_SECTION,
  "결정",
  "가정",
  "미정",
];
// "바뀌는 곳"의 세 줄이다. 엔진이 이 줄로 설계 단계를 열지 정한다.
const ENTRANCES_FIELD = "입구";
const DATA_FIELD = "데이터";
const DEPENDENCIES_FIELD = "의존성";
const CHANGE_FIELDS = [ENTRANCES_FIELD, DATA_FIELD, DEPENDENCIES_FIELD];
export const ENTRANCE_TYPES = [
  "화면",
  "대화상자",
  "API",
  "실행 파일",
  "공개 입구",
] as const;
const EXISTING_ENTRANCE = /^바꿈\s+(\S+)$/;
const NEW_ENTRANCE = new RegExp(
  `^새\\s+(${ENTRANCE_TYPES.join("|")})\\s+(\\S+)$`,
);
// 기능 지도의 파일 이름에서 .md를 뺀 것이다. 영문 소문자, 숫자, 하이픈만 쓴다.
export const MAP_NAME = /^[a-z0-9][a-z0-9-]*$/;
const PATH_LIKE = /\/|\.[A-Za-z0-9]+$/;
const ENTRANCE_EXAMPLE =
  '"- 입구: 바꿈 settings, 새 화면 /orders/new"처럼 기존 입구는 "바꿈 <지도 이름>"이나 "바꿈 <입구 파일의 경로>"로, 새 입구는 "새 <화면|대화상자|API|실행 파일|공개 입구> <이름>"으로 쓰고 쉼표로 나눈다';
const FUNCTIONAL = "기능 요구사항";
const NON_FUNCTIONAL = "비기능 요구사항";
const SIZES: Size[] = ["작음", "보통"];
const MAXIMUM_REQUIREMENTS: Record<Size, number> = { 작음: 10, 보통: 30 };
const METHODS = [AUTOMATED_TEST, EXECUTION_CHECK, USER_CHECK];
const PRIORITIES = ["필수", "선택"];
const SOURCES = ["요청", "답"];
const RESEARCH_BASIS = "조사";
const BASES = ["목적", "제약", RESEARCH_BASIS, WEAK_BASIS];
const DECISION_FIELDS = ["이유", "근거", "버린 선택지"];
// 조사한 근거에는 본 것이 있어야 한다. 주소, 백틱으로 쓴 이름, "/"가 든 경로, 확장자가 있는 파일 이름 중 하나를 찾는다.
// 경로와 파일 이름에는 한글을 쓸 수 있다. 경로에는 글자가 하나 이상 있어야 한다("1/2"는 경로가 아니다).
// 확장자는 영문자로 시작하는 2자에서 5자다. "e.g."와 "1.x"는 파일 이름으로 보지 않는다.
const SOURCE_REFERENCE = new RegExp(
  [
    String.raw`https?:\/\/\S+`,
    "`[^`]+`",
    String.raw`(?=[\p{L}\p{N}_.\/-]*\p{L})[\p{L}\p{N}_.-]+(?:\/[\p{L}\p{N}_.-]+)+`,
    String.raw`[\p{L}\p{N}_-]+\.[A-Za-z][A-Za-z0-9]{1,4}(?![A-Za-z0-9])`,
  ].join("|"),
  "u",
);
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
const OPEN_ITEM_FIELDS = ["해결 방법", "담당", "빠지는 것"];
const MINIMUM_CRITERIA = 2;
const MAXIMUM_CRITERIA = 6;
const MINIMUM_OTHER_EXAMPLES = 2;

const HEADING = /^(#{1,6})\s+(.+?)\s*$/;
const FENCE = /^\s*(```|~~~)/;
const TOP_ITEM = /^-\s+(.*)$/;
const NESTED_ITEM = /^\s{2,}-\s+(.*)$/;
const NESTED_LINE = /^\s{2,}\S/;
const FIELD = /^([^:：]+?)\s*[:：]\s*(.*)$/;
const NUMBERED = /^([A-Z]+\d+)\.\s+(.+)$/;
const BLOCK_TITLE = /^(CN|ET)\d+$/;
const STORY_TITLE = /^US(\d+)\.(\d+)$/;
const CRITERION_TITLE = /^AC(\d+)\.(\d+)\.(\d+)$/;
const STORY_REQUIREMENT_ID = /(?<![A-Za-z-])(?:NFR|FR)\d+/g;
const DECISION_ID = /^D\d+$/;
const SOURCE_MARK = /\s*\[([^[\]]*)\]\s*$/;
const SIZE_LINE = /^크기\s*[:：]\s*(.*)$/;
const REASON = /이유\s*[:：]\s*\S/;
const RANGE_WORD = /이상|이하|초과|미만/;
const DIGIT = /\d/;
const EMPTY_MARK = /^(?:-\s+)?없음\.?$/;
const STEP = /^(Given|When|Then)\s+(.+)$/;
const UNOBSERVABLE = /자연스럽|처럼\s*보인/;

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
  "출처 표시가 사실과 맞는지는 검사하지 않는다. 표시의 형식과 결정 ID가 있는지만 본다.",
  "결정의 근거가 사실과 맞는지는 검사하지 않는다. 근거가 목적, 제약, 조사, 시작값 중 하나인지와, 조사일 때 이유에 파일 경로나 주소가 있는지만 본다.",
  "크기가 작업에 맞는지는 검사하지 않는다. 크기마다 기능 요구사항과 비기능 요구사항의 수만 본다.",
  "판정 방법이 기준에 맞는지는 검사하지 않는다. 에이전트가 실행해서 볼 수 있는 결과에 사용자 확인을 썼는지는 보지 않는다.",
  "필요한 동작이 빠졌는지와 요구사항끼리 어긋나는지는 검사하지 않는다.",
  "금지 표현은 요구사항 문장과 Given, When, Then 줄에서만 찾는다. 용어, 범위 밖, 결정, 가정, 미정 섹션과 스토리 문장에서는 찾지 않는다.",
  '양이 바뀌는 동작("늘린다", "높인다")에 수치가 있는지는 검사하지 않는다.',
  "용어집에 없는 명사가 있는지는 검사하지 않는다. 형태소 분석이 필요하다. 용어집의 쓰지 않는 말만 찾는다.",
  "범위 표현 중 부터와 까지는 양쪽에 수치가 있을 때만 찾는다.",
  "수치가 있는 요구사항에 경계값을 쓴 인수 기준이 있는지는 검사하지 않는다. 사람이나 모델이 판단한다.",
  "문장 규칙 S1, S2, S3, S4, S6, V4, N4, A3, C2, C3, C4는 검사하지 않는다. 사람이나 모델이 판단한다.",
  "여러 독자의 해석이 같은지는 검사하지 않는다.",
  '"바뀌는 곳"이 실제 변경과 맞는지는 형식 검사가 보지 않는다. 개발 단계와 검증 단계의 declared-changes 검사가 본다.',
];

export type Size = "작음" | "보통";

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
  declared: Declaration | null;
};

export type EntranceType = (typeof ENTRANCE_TYPES)[number];

// "바뀌는 곳"의 입구 항목이다. 기존 입구는 지도 이름이나 입구 파일의 경로(ref)로, 새 입구는 종류와 이름으로 적는다.
export type Entrance =
  | { kind: "existing"; ref: string }
  | { kind: "new"; type: EntranceType; name: string };

// 요구사항 문서의 "바뀌는 곳"이다. 없음이면 목록이 비어 있다. lines는 문서에 적힌 값 그대로다.
export type Declaration = {
  entrances: Entrance[];
  data: string[];
  dependencies: string[];
  lines: { entrances: string; data: string; dependencies: string };
  fieldLines: { entrances: number; data: number; dependencies: number };
};

export type Criterion = {
  id: string;
  requirements: string[];
  method: string;
  given: string[];
  when: string[];
  then: string[];
};

export type Decision = {
  id: string;
  text: string;
  reason: string;
  basis: string;
  rejected: string;
};

export type Requirement = { id: string; text: string; sources: string[] };

export type Story = {
  id: string;
  text: string;
  requirements: string[];
  priority: string;
};

// CN, ET 블록의 칸이다. 칸의 이름을 열쇠로, 값을 문자열로 둔다.
export type Block = { id: string; fields: Record<string, string> };

export type SpecSummary = {
  size: Size;
  purpose: string;
  requirements: Requirement[];
  outOfScope: string[];
  decisions: Decision[];
  counts: {
    functional: number;
    nonFunctional: number;
    constraints: number;
    others: number;
  };
  methods: Record<string, number>;
  criteria: Criterion[];
  assumptions: { id: string; text: string }[];
  openItems: { id: string; text: string; excluded: string }[];
  terms: string[];
  stories: Story[];
  blocks: Block[];
  declared: Declaration | null;
};

export type Line = { number: number; text: string };
export type Section = { title: string; line: number; body: Line[] };
export type Field = { value: string; line: number; items: Line[] };
export type Report = (line: number, rule: string, message: string) => void;
type Avoided = { word: string; term: string; pattern: RegExp };
type Sentence = { line: number; text: string };
type Item = { id: string; line: number; text: string; nested: Line[] };
type Steps = Pick<Criterion, "given" | "when" | "then" | "method">;
type Requirements = Omit<
  SpecSummary,
  "size" | "methods" | "criteria" | "stories"
> & {
  size: Size | null;
  ids: Set<string>;
  criteria: Criterion[];
  blockCriteria: Criterion[];
};

// 설계 문서와 계약 문서는 설계 단계가 있는 작업만 쓴다. 이전 작업의 폴더에는 없어서 해시 목록이 그대로다.
export function documentPaths(work: string): {
  requirements: string;
  stories: string;
  design: string;
  contract: string;
} {
  const dir = `${WORK_DOCS_DIR}/${work}`;
  return {
    requirements: `${dir}/requirements.md`,
    stories: `${dir}/stories.md`,
    design: `${dir}/design.md`,
    contract: `${dir}/contract.md`,
  };
}

export function hashText(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

export function hashFile(root: string, path: string): string | null {
  try {
    return hashText(readFileSync(join(root, path)));
  } catch {
    return null;
  }
}

// extra는 작업 폴더 밖에 있지만 승인에 묶는 문서다. 설계 단계가 있는 작업은 컨벤션 문서를 넣는다.
export function hashDocuments(
  root: string,
  work: string,
  extra: string[] = [],
): DocumentRef[] {
  return [...Object.values(documentPaths(work)), ...extra].flatMap((path) => {
    const sha256 = existsSync(join(root, path)) ? hashFile(root, path) : null;
    return sha256 === null ? [] : [{ path, sha256 }];
  });
}

export function sameDocuments(a: DocumentRef[], b: DocumentRef[]): boolean {
  const key = (documents: DocumentRef[]) =>
    documents
      .map((document) => `${document.path}:${document.sha256}`)
      .sort()
      .join("\n");
  return a.length > 0 && key(a) === key(b);
}

export function readLines(file: string): Line[] {
  const lines: Line[] = [];
  let fenced = false;
  readFileSync(file, "utf8")
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .forEach((text, index) => {
      if (FENCE.test(text)) {
        fenced = !fenced;
        return;
      }
      // 줄 앞의 탭은 공백 네 칸으로 읽는다. 탭으로 들여 쓴 칸도 들여쓰기로 읽힌다.
      const expanded = text.replace(/^[ \t]+/, (indent) =>
        indent.replaceAll("\t", "    "),
      );
      if (!fenced) lines.push({ number: index + 1, text: expanded });
    });
  return lines;
}

export function headingOf(line: Line): { level: number; title: string } | null {
  const match = HEADING.exec(line.text);
  if (match === null) return null;
  return { level: (match[1] ?? "").length, title: match[2] ?? "" };
}

export function split(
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

export function isBlank(lines: Line[]): boolean {
  return lines.every((line) => line.text.trim() === "");
}

export function topItems(lines: Line[]): Line[] {
  return lines.flatMap((line) => {
    const match = TOP_ITEM.exec(line.text);
    return match === null
      ? []
      : [{ number: line.number, text: match[1] ?? "" }];
  });
}

function dedent(lines: Line[]): Line[] {
  const indent = Math.min(
    ...lines.map((line) => line.text.length - line.text.trimStart().length),
  );
  return lines.map((line) => ({
    number: line.number,
    text: line.text.slice(indent),
  }));
}

export function parseFields(lines: Line[]): Map<string, Field> {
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

export function isFilled(field: Field | undefined): field is Field {
  return field !== undefined && (field.value !== "" || field.items.length > 0);
}

export function fieldText(field: Field | undefined): string {
  if (field === undefined) return "";
  return [field.value, ...field.items.map((item) => item.text)]
    .filter((text) => text !== "")
    .join("\n");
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

export function reportDuplicates(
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

// 값이 한 줄인 칸(근거, 판정 방법, 우선순위, 종류)이다. 값을 다음 줄에 들여 쓰면 선택지 검사를 건너뛰므로 문제로 알린다.
function checkInline(
  field: Field | undefined,
  name: string,
  rule: string,
  report: Report,
): boolean {
  if (field === undefined || field.value !== "" || field.items.length === 0) {
    return true;
  }
  report(
    field.line,
    rule,
    `"${name}"의 값은 같은 줄에 쓴다. "- ${name}: 값" 형식으로 쓰고 다음 줄에 들여 쓰지 않는다.`,
  );
  return false;
}

function checkChoice(
  field: Field | undefined,
  name: string,
  choices: string[],
  report: Report,
): void {
  if (!checkInline(field, name, "블록", report)) return;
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

function numberedItems(
  section: Section,
  prefix: string,
  example: string,
  report: Report,
): Item[] {
  const groups: { head: Line; nested: Line[] }[] = [];
  for (const line of section.body) {
    const top = TOP_ITEM.exec(line.text);
    const group = groups.at(-1);
    if (top !== null) {
      groups.push({
        head: { number: line.number, text: top[1] ?? "" },
        nested: [],
      });
    } else if (NESTED_LINE.test(line.text) && group !== undefined) {
      group.nested.push(line);
    } else if (line.text.trim() !== "" && !EMPTY_MARK.test(line.text.trim())) {
      // "* FR1.", "1. FR1.", " - FR1."처럼 쓴 줄은 항목으로 읽지 않는다. 버리지 않고 알린다.
      report(
        line.number,
        "형식",
        `"${section.title}"의 항목은 "${example}" 형식으로 한 줄에 하나씩 쓴다. 줄 맨 앞에 "- "를 쓴다.`,
      );
    }
  }
  const found: Item[] = [];
  for (const { head, nested } of groups) {
    if (EMPTY_MARK.test(head.text)) continue;
    const match = NUMBERED.exec(head.text);
    const id = match?.[1] ?? "";
    if (match === null || id.replace(/\d+$/, "") !== prefix) {
      report(
        head.number,
        "형식",
        `"${section.title}"의 항목은 "${example}" 형식으로 한 줄에 하나씩 쓴다.`,
      );
      continue;
    }
    found.push({
      id,
      line: head.number,
      text: match[2] ?? "",
      nested: dedent(nested),
    });
  }
  return found;
}

function readSteps(
  label: string,
  items: Line[],
  line: number,
  rule: string,
  sentences: Sentence[],
  report: Report,
): Steps {
  const steps: Record<string, string[]> = { Given: [], When: [], Then: [] };
  const methods: string[] = [];
  for (const item of items) {
    const step = STEP.exec(item.text);
    const field = FIELD.exec(item.text);
    if (step !== null) {
      const text = step[2] ?? "";
      steps[step[1] ?? ""]?.push(text);
      sentences.push({ line: item.number, text });
      const unobservable = UNOBSERVABLE.exec(text);
      if (step[1] === "Then" && unobservable !== null) {
        report(
          item.number,
          "Then",
          `"${unobservable[0]}": 볼 수 있는 결과를 쓴다. 무엇이 화면이나 출력에 나오는지 쓴다.`,
        );
      }
    } else if (field !== null && (field[1] ?? "").trim() === "판정 방법") {
      methods.push((field[2] ?? "").trim());
    } else {
      report(
        item.number,
        rule,
        `${label}에는 Given, When, Then, 판정 방법 줄만 쓴다.`,
      );
    }
  }
  const missing = Object.entries(steps)
    .filter(([, texts]) => texts.length === 0)
    .map(([name]) => name);
  if (missing.length > 0) {
    report(
      line,
      rule,
      `${label}에 ${missing.join(", ")} 줄이 없다. "- Given [처음 상태]", "- When [사건]", "- Then [관찰할 수 있는 결과]"를 쓴다.`,
    );
  }
  const method = methods[0] ?? "";
  if (methods.length > 1) {
    report(
      line,
      rule,
      `${label}에 판정 방법 줄이 ${methods.length}개다. 판정 방법은 한 줄만 쓴다.`,
    );
  } else if (!METHODS.includes(method)) {
    report(
      line,
      rule,
      `${label}의 "- 판정 방법:"에 ${METHODS.join(", ")} 중 하나를 쓴다.`,
    );
  }
  return {
    given: steps.Given ?? [],
    when: steps.When ?? [],
    then: steps.Then ?? [],
    method,
  };
}

function isStepLine(line: Line): boolean {
  const field = FIELD.exec(line.text);
  return STEP.test(line.text) || (field?.[1] ?? "").trim() === "판정 방법";
}

function readSource(
  item: Item,
  decisions: Set<string>,
  report: Report,
): Requirement {
  const match = SOURCE_MARK.exec(item.text);
  if (match === null) {
    report(
      item.line,
      "출처",
      `${item.id}의 문장 끝에 출처를 쓴다. 출처는 요청, 답, "결정"의 ID 중 하나 이상이고 쉼표로 나눈다. 예: [요청], [답, D1]`,
    );
    return { id: item.id, text: item.text, sources: [] };
  }
  const sources = (match[1] ?? "").split(",").map((s) => s.trim());
  for (const source of sources) {
    if (SOURCES.includes(source)) continue;
    if (!DECISION_ID.test(source)) {
      report(
        item.line,
        "출처",
        `${item.id}의 출처에 쓸 수 없는 값이 있다: "${source}". 출처에는 요청, 답, "결정"의 ID(D1)만 쓴다.`,
      );
    } else if (!decisions.has(source)) {
      report(
        item.line,
        "출처",
        `${item.id}의 출처가 "결정"에 없는 ID를 가리킨다: ${source}. "결정"에 ${source}를 쓰거나 출처를 고친다.`,
      );
    }
  }
  return {
    id: item.id,
    text: item.text.slice(0, match.index).trimEnd(),
    sources,
  };
}

function checkBlock(
  section: Section,
  sentences: Sentence[],
  report: Report,
): { criterion: Criterion; block: Block } | null {
  const prefix = section.title.replace(/\d+$/, "");
  const rule = BLOCK_FIELDS[prefix];
  if (rule === undefined) return null;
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
  checkInline(kind, "종류", "블록", report);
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
  return {
    criterion: {
      id: section.title,
      requirements: [section.title],
      method: fields.get("판정 방법")?.value ?? "",
      given: [],
      when: [],
      then: body === undefined || body.value === "" ? [] : [body.value],
    },
    block: {
      id: section.title,
      fields: Object.fromEntries(
        [...fields].map(([name, field]) => [name, fieldText(field)]),
      ),
    },
  };
}

function readDecision(item: Item, report: Report): Decision {
  const fields = parseFields(item.nested);
  for (const name of DECISION_FIELDS) {
    if (!isFilled(fields.get(name))) {
      const none =
        name === "버린 선택지" ? ' 버린 선택지가 없으면 "없음"을 쓴다.' : "";
      report(
        item.line,
        "결정",
        `${item.id}에 "${name}" 칸이 없거나 비어 있다. ${item.id} 바로 아래에 들여 써서 "- ${name}: 값"을 쓴다.${none}`,
      );
    }
  }
  const basis = fields.get("근거");
  checkInline(basis, "근거", "결정", report);
  if (
    basis !== undefined &&
    basis.value !== "" &&
    !BASES.includes(basis.value)
  ) {
    report(
      basis.line,
      "결정",
      `${item.id}의 "근거"는 ${BASES.join(", ")} 중 하나다. 근거가 약하면 시작값을 쓴다.`,
    );
  }
  const reason = fields.get("이유");
  if (
    basis?.value === RESEARCH_BASIS &&
    isFilled(reason) &&
    !SOURCE_REFERENCE.test(fieldText(reason))
  ) {
    report(
      reason.line,
      "결정",
      `${item.id}의 근거가 조사다. "이유"에 본 파일의 경로나 주소를 쓴다. 확장자도 "/"도 없는 이름은 \`Makefile\`처럼 백틱으로 감싼다. 본 것이 없으면 근거를 ${WEAK_BASIS}으로 바꾼다.`,
    );
  }
  return {
    id: item.id,
    text: item.text,
    reason: fieldText(fields.get("이유")),
    basis: fieldText(basis),
    rejected: fieldText(fields.get("버린 선택지")),
  };
}

function readOpenItem(
  item: Item,
  report: Report,
): SpecSummary["openItems"][number] {
  const fields = parseFields(item.nested);
  for (const name of OPEN_ITEM_FIELDS) {
    if (!isFilled(fields.get(name))) {
      report(
        item.line,
        "형식",
        `${item.id}에 "${name}" 칸이 없거나 비어 있다. ${item.id} 바로 아래에 들여 써서 "- ${name}: 값"을 쓴다.`,
      );
    }
  }
  for (const [name, field] of fields) {
    if (!OPEN_ITEM_FIELDS.includes(name)) {
      report(
        field.line,
        "형식",
        `${item.id}에는 ${OPEN_ITEM_FIELDS.join(", ")} 칸만 쓴다: "${name}". 에이전트가 정할 수 있는 값이면 "결정"에 쓴다.`,
      );
    }
  }
  return {
    id: item.id,
    text: item.text,
    excluded: fieldText(fields.get("빠지는 것")),
  };
}

function readHead(head: Line[], report: Report): Size | null {
  const title = head.findIndex((line) => headingOf(line)?.level === 1);
  if (title === -1) {
    report(1, "섹션", '첫 줄에 "# [작업 제목]"을 쓴다.');
  }
  const found = head.slice(title + 1).flatMap((line) => {
    const match = SIZE_LINE.exec(line.text.trim());
    return match === null
      ? []
      : [{ line: line.number, value: (match[1] ?? "").trim() }];
  });
  const [first, second] = found;
  if (first === undefined) {
    report(
      1,
      "크기",
      '제목 아래, 첫 "##" 섹션 앞에 "크기: 작음"이나 "크기: 보통"을 한 줄로 쓴다.',
    );
    return null;
  }
  if (second !== undefined) {
    report(second.line, "크기", "크기 줄이 두 번 나온다. 크기는 한 줄만 쓴다.");
  }
  const size = SIZES.find((value) => value === first.value);
  if (size === undefined) {
    report(
      first.line,
      "크기",
      `크기의 값은 ${SIZES.join(", ")} 중 하나다: "${first.value}".`,
    );
    return null;
  }
  return size;
}

// optional의 섹션은 없어도 문제로 보지 않는다. 설계 단계가 없던 엔진으로 시작한 작업의 "바뀌는 곳"이 그렇다.
function checkSections(
  sections: Section[],
  report: Report,
  optional: string[],
): Map<string, Section> {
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
  const listed = SECTIONS.filter(
    (name) => !optional.includes(name) || byTitle.has(name),
  ).join(", ");
  for (const name of SECTIONS) {
    const section = byTitle.get(name);
    if (section === undefined) {
      if (optional.includes(name)) continue;
      report(
        1,
        "섹션",
        `"## ${name}" 섹션이 없다. 섹션은 ${listed}의 순서로 모두 쓴다. 내용이 없으면 "없음"을 쓴다.`,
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
      `섹션의 순서가 다르다. ${listed}의 순서로 쓴다.`,
    );
  }
  return byTitle;
}

// 쉼표로 나눈 값이다. "없음"이면 빈 목록이다.
function listValue(value: string): string[] {
  if (EMPTY_MARK.test(value.trim())) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

function readEntrance(
  item: string,
  line: number,
  report: Report,
): Entrance | null {
  const existing = EXISTING_ENTRANCE.exec(item);
  if (existing !== null) {
    const ref = existing[1] ?? "";
    if (!MAP_NAME.test(ref) && !PATH_LIKE.test(ref)) {
      report(
        line,
        CHANGES_SECTION,
        `바꾸는 기존 입구는 docs/features/의 지도 이름(영문 소문자, 숫자, 하이픈)이나 입구 파일의 경로로 쓴다: "${ref}".`,
      );
      return null;
    }
    return { kind: "existing", ref };
  }
  const created = NEW_ENTRANCE.exec(item);
  if (created === null) {
    report(
      line,
      CHANGES_SECTION,
      `"${ENTRANCES_FIELD}"의 항목을 읽지 못했다: "${item}". ${ENTRANCE_EXAMPLE}. 바꾸는 입구가 없으면 "- ${ENTRANCES_FIELD}: 없음"을 쓴다.`,
    );
    return null;
  }
  const type = ENTRANCE_TYPES.find((value) => value === created[1]) ?? "화면";
  const name = created[2] ?? "";
  if ((type === "화면" || type === "API") && !name.startsWith("/")) {
    report(
      line,
      CHANGES_SECTION,
      `새 ${type}의 이름은 "/"로 시작하는 주소로 쓴다: "${name}". 예: "새 ${type} ${type === "API" ? "/api/orders" : "/orders/new"}"`,
    );
    return null;
  }
  if (type === "대화상자" && !MAP_NAME.test(name)) {
    report(
      line,
      CHANGES_SECTION,
      `새 대화상자의 이름은 "<여는 화면의 지도 이름>-<대화상자 이름>"을 영문 소문자, 숫자, 하이픈으로 쓴다: "${name}". 예: "새 대화상자 settings-delete-confirm"`,
    );
    return null;
  }
  return { kind: "new", type, name };
}

// "바뀌는 곳"의 세 줄을 읽는다. 줄이 빠지거나 형식이 틀리면 알리고, 읽은 만큼 돌려준다.
function readDeclaration(section: Section, report: Report): Declaration {
  const fields = parseFields(section.body);
  const declared: Declaration = {
    entrances: [],
    data: [],
    dependencies: [],
    lines: { entrances: "", data: "", dependencies: "" },
    fieldLines: {
      entrances: fields.get(ENTRANCES_FIELD)?.line ?? section.line,
      data: fields.get(DATA_FIELD)?.line ?? section.line,
      dependencies: fields.get(DEPENDENCIES_FIELD)?.line ?? section.line,
    },
  };
  for (const line of section.body) {
    const text = line.text.trim();
    if (text === "") continue;
    const top = TOP_ITEM.exec(line.text);
    const name = (FIELD.exec(top?.[1] ?? "")?.[1] ?? "").trim();
    if (top === null || !CHANGE_FIELDS.includes(name)) {
      report(
        line.number,
        CHANGES_SECTION,
        `"${CHANGES_SECTION}"에는 "- ${ENTRANCES_FIELD}:", "- ${DATA_FIELD}:", "- ${DEPENDENCIES_FIELD}:" 세 줄만 쓴다. 값은 같은 줄에 쓰고, 여러 개면 쉼표로 나눈다.`,
      );
    }
  }
  for (const name of CHANGE_FIELDS) {
    const field = fields.get(name);
    if (field === undefined || field.value === "") {
      report(
        field?.line ?? section.line,
        CHANGES_SECTION,
        `"${CHANGES_SECTION}"에 "- ${name}:" 줄이 없거나 같은 줄에 값이 없다. ${name === ENTRANCES_FIELD ? "바꾸는 입구" : name === DATA_FIELD ? "모양이 바뀌는 데이터" : "새 의존성"}가 없으면 "- ${name}: 없음"을 쓴다.`,
      );
    }
  }
  const entrances = fields.get(ENTRANCES_FIELD);
  if (entrances !== undefined && entrances.value !== "") {
    declared.lines.entrances = entrances.value;
    const seen = new Set<string>();
    for (const item of listValue(entrances.value.replaceAll("`", ""))) {
      if (seen.has(item)) {
        report(
          entrances.line,
          CHANGES_SECTION,
          `"${ENTRANCES_FIELD}"에 같은 항목이 두 번 나온다: "${item}".`,
        );
        continue;
      }
      seen.add(item);
      const entrance = readEntrance(item, entrances.line, report);
      if (entrance !== null) declared.entrances.push(entrance);
    }
  }
  const data = fields.get(DATA_FIELD);
  if (data !== undefined) {
    declared.lines.data = data.value;
    declared.data = listValue(data.value);
  }
  const dependencies = fields.get(DEPENDENCIES_FIELD);
  if (dependencies !== undefined) {
    declared.lines.dependencies = dependencies.value;
    declared.dependencies = listValue(dependencies.value.replaceAll("`", ""));
  }
  return declared;
}

function readRequirements(
  lines: Line[],
  avoided: Avoided[],
  report: Report,
  declarationRequired: boolean,
): Requirements {
  const ids: { id: string; line: number }[] = [];
  const sentences: Sentence[] = [];
  const { head, sections } = split(lines, 2);
  const size = readHead(head, report);
  const byTitle = checkSections(
    sections,
    report,
    declarationRequired ? [] : [CHANGES_SECTION],
  );
  const changes = byTitle.get(CHANGES_SECTION);
  const result: Requirements = {
    size,
    purpose: (byTitle.get("목적")?.body ?? [])
      .map((line) => line.text)
      .join("\n")
      .trim(),
    requirements: [],
    outOfScope: [],
    decisions: [],
    counts: { functional: 0, nonFunctional: 0, constraints: 0, others: 0 },
    assumptions: [],
    openItems: [],
    terms: (byTitle.get("용어")?.body ?? []).flatMap((line) => {
      const text = line.text.trim().replace(/^-\s+/, "");
      return text === "" || EMPTY_MARK.test(text) ? [] : [text];
    }),
    blocks: [],
    declared:
      changes === undefined || isBlank(changes.body)
        ? null
        : readDeclaration(changes, report),
    ids: new Set(),
    criteria: [],
    blockCriteria: [],
  };

  const decisions = byTitle.get("결정");
  if (decisions !== undefined) {
    const items = numberedItems(
      decisions,
      "D",
      "- D1. [에이전트가 정한 것]",
      report,
    );
    ids.push(...items);
    result.decisions = items.map((item) => readDecision(item, report));
  }
  const decisionIds = new Set(result.decisions.map((decision) => decision.id));

  const requirements = byTitle.get("요구사항");
  if (requirements !== undefined) {
    const { head: intro, sections: all } = split(requirements.body, 3);
    const stray = intro.find((line) => line.text.trim() !== "");
    if (stray !== undefined) {
      report(
        stray.number,
        "형식",
        `"## 요구사항" 바로 아래에는 항목을 쓰지 않는다. 항목은 "### ${FUNCTIONAL}", "### ${NON_FUNCTIONAL}", 블록 제목 아래에 쓴다.`,
      );
    }
    // 같은 제목의 하위 섹션이 다시 나오면 알리고 앞의 것만 읽는다.
    const named = new Map<string, Section>();
    const parts: Section[] = [];
    for (const part of all) {
      if (named.has(part.title)) {
        report(
          part.line,
          "섹션",
          `하위 섹션이 두 번 나온다: "### ${part.title}". 항목을 한 섹션에 모아서 쓴다.`,
        );
        continue;
      }
      named.set(part.title, part);
      parts.push(part);
    }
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
        : numberedItems(
            functional,
            "FR",
            "- FR1. [조건], 시스템은 [대상]을 [동작]한다. [요청]",
            report,
          );
    const nfrs =
      nonFunctional === undefined
        ? []
        : numberedItems(
            nonFunctional,
            "NFR",
            "- NFR1. 시스템은 [기준 시점]부터 [수치와 단위] 이하에 [대상]을 [동작]한다. [D1]",
            report,
          );
    for (const item of [...frs, ...nfrs]) {
      ids.push(item);
      result.ids.add(item.id);
      const requirement = readSource(item, decisionIds, report);
      const sentence = requirement.text;
      result.requirements.push(requirement);
      sentences.push({ line: item.line, text: sentence });
      if (!sentence.includes("시스템은")) {
        report(
          item.line,
          "S5",
          `${item.id}의 주체가 시스템이 아니다. 사용자의 행위는 조건으로 쓰고 "시스템은 [대상]을 [동작]한다"로 쓴다.`,
        );
      }
      if (
        item.id.startsWith("NFR") &&
        (!DIGIT.test(sentence) || !RANGE_WORD.test(sentence))
      ) {
        report(
          item.line,
          "NFR",
          `${item.id}에 수치와 범위 표현(이상, 이하, 초과, 미만)이 있어야 한다. 수치로 쓸 수 없으면 기능 요구사항으로 쓴다.`,
        );
      }
      const steps = topItems(item.nested);
      if (size === "작음") {
        result.criteria.push({
          id: item.id,
          requirements: [item.id],
          ...readSteps(
            `${item.id} 아래`,
            steps,
            item.line,
            "확인 방법",
            sentences,
            report,
          ),
        });
      } else if (size === "보통" && steps.some(isStepLine)) {
        report(
          item.line,
          "확인 방법",
          `크기가 보통이면 ${item.id} 아래에 Given, When, Then, 판정 방법 줄을 쓰지 않는다. 스토리 문서의 인수 기준으로 옮긴다.`,
        );
      }
    }
    const total = frs.length + nfrs.length;
    if (size !== null && total > MAXIMUM_REQUIREMENTS[size]) {
      report(
        requirements.line,
        "크기",
        size === "작음"
          ? `크기가 작음인데 기능 요구사항과 비기능 요구사항이 ${total}개다. 작음은 ${MAXIMUM_REQUIREMENTS.작음}개 이하다. 요구사항을 줄이거나, 크기를 보통으로 바꾸고 스토리 문서를 쓴다.`
          : `기능 요구사항과 비기능 요구사항이 ${total}개다. ${MAXIMUM_REQUIREMENTS.보통}개 이하로 쓴다. 넘으면 작업을 나누자고 사용자에게 제안한다.`,
      );
    }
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
      ids.push({ id: part.title, line: part.line });
      const checked = checkBlock(part, sentences, report);
      if (checked !== null) {
        result.blockCriteria.push(checked.criterion);
        result.blocks.push(checked.block);
      }
    }
    result.counts = {
      functional: frs.length,
      nonFunctional: nfrs.length,
      constraints: result.blockCriteria.filter((c) => c.id.startsWith("CN"))
        .length,
      others: result.blockCriteria.filter((c) => c.id.startsWith("ET")).length,
    };
    if (total + result.blockCriteria.length === 0) {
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
    result.outOfScope = items.map((item) => item.text);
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
    const items = numberedItems(
      assumptions,
      "A",
      "- A1. [참으로 두고 진행하는 사실]. 이유: [그렇게 본 이유]",
      report,
    );
    for (const item of items) {
      if (!REASON.test(item.text)) {
        report(
          item.line,
          "형식",
          `${item.id}에 "이유:"와 그렇게 본 이유를 같은 줄에 쓴다. 형식: "- A1. [참으로 두고 진행하는 사실]. 이유: [그렇게 본 이유]"`,
        );
      }
    }
    ids.push(...items);
    result.assumptions = items.map(({ id, text }) => ({ id, text }));
  }
  const openItems = byTitle.get("미정");
  if (openItems !== undefined) {
    const items = numberedItems(
      openItems,
      "T",
      "- T1. [지금 정할 수 없는 것]",
      report,
    );
    ids.push(...items);
    result.openItems = items.map((item) => readOpenItem(item, report));
  }
  reportDuplicates(ids, report);
  lint(sentences, avoided, report);
  return result;
}

function checkCriterion(
  criterion: Section,
  story: RegExpExecArray,
  requirements: string[],
  sentences: Sentence[],
  report: Report,
): Criterion | null {
  const match = CRITERION_TITLE.exec(criterion.title);
  if (match === null) {
    report(
      criterion.line,
      "인수 기준",
      `인수 기준의 제목이 아니다: "### ${criterion.title}". "### AC${story[1]}.${story[2]}.1" 형식으로 쓴다.`,
    );
    return null;
  }
  if (match[1] !== story[1] || match[2] !== story[2]) {
    report(
      criterion.line,
      "인수 기준",
      `인수 기준 ID의 앞 두 숫자가 스토리 ID와 다르다: ${criterion.title} (스토리 ${story[0]}).`,
    );
  }
  return {
    id: criterion.title,
    requirements,
    ...readSteps(
      criterion.title,
      topItems(criterion.body),
      criterion.line,
      "인수 기준",
      sentences,
      report,
    ),
  };
}

function readStories(
  lines: Line[],
  requirements: Set<string>,
  avoided: Avoided[],
  report: Report,
): { criteria: Criterion[]; stories: Story[] } {
  const ids: { id: string; line: number }[] = [];
  const sentences: Sentence[] = [];
  const criteria: Criterion[] = [];
  const stories: Story[] = [];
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
    const named = [...(targets?.value.match(STORY_REQUIREMENT_ID) ?? [])];
    if (targets !== undefined && targets.value !== "" && named.length === 0) {
      report(
        targets.line,
        "스토리",
        `${section.title}의 "요구사항" 줄에 FR이나 NFR의 ID가 없다.`,
      );
    }
    stories.push({
      id: section.title,
      text: fieldText(sentence),
      requirements: named,
      priority: fieldText(fields.get("우선순위")),
    });
    for (const id of named) {
      referenced.add(id);
      if (!requirements.has(id)) {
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
    for (const part of parts.sections) {
      ids.push({ id: part.title, line: part.line });
      const criterion = checkCriterion(part, story, named, sentences, report);
      if (criterion !== null) criteria.push(criterion);
    }
  }
  for (const id of requirements) {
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
  return { criteria, stories };
}

function inspect(
  root: string,
  work: string,
  declarationRequired = false,
): {
  documents: DocumentRef[];
  problems: Problem[];
  requirements: Requirements | null;
  criteria: Criterion[];
  stories: Story[];
} {
  const paths = documentPaths(work);
  const problems: Problem[] = [];
  const reporter =
    (file: string): Report =>
    (line, rule, message) => {
      problems.push({ file, line, rule, message });
    };
  const avoided = loadAvoided(root, problems);
  const storiesWritten = existsSync(join(root, paths.stories));
  let requirements: Requirements | null = null;
  let criteria: Criterion[] = [];
  let stories: Story[] = [];
  if (existsSync(join(root, paths.requirements))) {
    requirements = readRequirements(
      readLines(join(root, paths.requirements)),
      avoided,
      reporter(paths.requirements),
      declarationRequired,
    );
    if (requirements.size === "작음") {
      criteria = requirements.criteria;
      if (storiesWritten) {
        reporter(paths.stories)(
          1,
          "파일",
          "크기가 작음이면 스토리 문서를 쓰지 않는다. 파일을 지운다.",
        );
      }
    } else if (requirements.size === "보통" && storiesWritten) {
      ({ criteria, stories } = readStories(
        readLines(join(root, paths.stories)),
        requirements.ids,
        avoided,
        reporter(paths.stories),
      ));
    } else if (requirements.size === "보통") {
      reporter(paths.stories)(
        1,
        "파일",
        "스토리 문서가 없다. 크기가 보통이면 이 경로에 스토리 문서를 쓴다.",
      );
    }
    criteria = [...criteria, ...requirements.blockCriteria];
  } else {
    reporter(paths.requirements)(
      1,
      "파일",
      "요구사항 문서가 없다. 이 경로에 요구사항 문서를 쓴다.",
    );
  }
  problems.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  const specPaths = [paths.requirements, paths.stories];
  return {
    documents: hashDocuments(root, work).filter((document) =>
      specPaths.includes(document.path),
    ),
    problems,
    requirements,
    criteria,
    stories,
  };
}

// declarationRequired가 참이면 "바뀌는 곳" 섹션이 없을 때 문제로 본다. 설계 단계가 있는 작업이 그렇다.
export function checkSpec(
  root: string,
  work: string,
  declarationRequired = false,
): SpecResult {
  const { documents, problems, requirements } = inspect(
    root,
    work,
    declarationRequired,
  );
  return {
    documents,
    problems,
    notChecked: NOT_CHECKED,
    declared: requirements?.declared ?? null,
  };
}

// 설계 문서가 출처로 가리킬 수 있는 ID와 "바뀌는 곳"을 읽는다. 형식 검사를 통과하지 않는 문서에서도 읽는다.
// 설계 문서의 문제를 요구사항 문서의 문제와 함께 알리려는 것이다. 요구사항 문서가 없으면 null이다.
export function readSpecReferences(
  root: string,
  work: string,
): { declared: Declaration | null; ids: Set<string> } | null {
  if (!existsSync(join(root, documentPaths(work).requirements))) return null;
  const { requirements, criteria, stories } = inspect(root, work);
  const ids = new Set<string>([
    ...(requirements?.ids ?? []),
    ...(requirements?.blocks ?? []).map((block) => block.id),
    ...criteria.map((criterion) => criterion.id),
    ...stories.map((story) => story.id),
  ]);
  return { declared: requirements?.declared ?? null, ids };
}

// 앞 작업의 기준을 읽는다. summarizeSpec과 달리 지금의 형식 검사를 통과하지 않는 문서에서도 읽는다.
// 용어집이나 형식 규칙이 바뀌어도 앞 작업이 확인한 기준은 그대로이기 때문이다. 요구사항 문서가 없으면 null이다.
export function readCriteria(root: string, work: string): Criterion[] | null {
  if (!existsSync(join(root, documentPaths(work).requirements))) return null;
  return inspect(root, work).criteria;
}

export function summarizeSpec(root: string, work: string): SpecSummary | null {
  const { problems, requirements, criteria, stories } = inspect(root, work);
  if (
    problems.length > 0 ||
    requirements === null ||
    requirements.size === null
  ) {
    return null;
  }
  const methods: Record<string, number> = Object.fromEntries(
    METHODS.map((method) => [method, 0]),
  );
  for (const { method } of criteria) {
    methods[method] = (methods[method] ?? 0) + 1;
  }
  return {
    size: requirements.size,
    purpose: requirements.purpose,
    requirements: requirements.requirements,
    outOfScope: requirements.outOfScope,
    decisions: requirements.decisions,
    counts: requirements.counts,
    methods,
    criteria,
    assumptions: requirements.assumptions,
    openItems: requirements.openItems,
    terms: requirements.terms,
    stories,
    blocks: requirements.blocks,
    declared: requirements.declared,
  };
}
