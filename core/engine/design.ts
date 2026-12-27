import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, posix } from "node:path";
import { isTestFile } from "./checks.ts";
import {
  CONVENTIONS_FILE,
  hasProductCode,
  readConventions,
} from "./conventions.ts";
import { isRecord } from "./errors.ts";
import { FEATURES_DIR, listEntrances, mapsReaching } from "./features.ts";
import { fileAt, workBase } from "./git.ts";
import type { DocumentRef, ProjectSnapshot, WorkState } from "./record.ts";
import {
  documentPaths,
  fieldText,
  hashDocuments,
  hashFile,
  hashText,
  headingOf,
  isBlank,
  isFilled,
  MAP_NAME,
  parseFields,
  readLines,
  readSpecReferences,
  reportDuplicates,
  split,
  CHANGES_SECTION,
  type Declaration,
  type Entrance,
  type Field,
  type Line,
  type Problem,
  type Report,
  type Section,
} from "./spec.ts";

export const DESIGN_STAGE = "08-design";
const PACKAGE_FILE = "package.json";

export type ConditionId = 1 | 2 | 3 | 4;
export type Condition = { id: ConditionId; reason: string };

const NEW_ENTRANCE_SECTION = "새 입구";
const DATA_SECTION = "데이터";
const DEPENDENCY_SECTION = "의존성";
const SHARED_SECTION = "함께 쓰는 코드";
const DEVIATION_SECTION = "컨벤션과 다른 점";
// 조건마다 설계 문서에 쓰는 섹션이다. "컨벤션과 다른 점"은 설계 문서가 있으면 언제나 쓴다.
const CONDITION_SECTIONS: Record<ConditionId, string> = {
  1: NEW_ENTRANCE_SECTION,
  2: DATA_SECTION,
  3: DEPENDENCY_SECTION,
  4: SHARED_SECTION,
};
const DESIGN_SECTIONS = [
  NEW_ENTRANCE_SECTION,
  DATA_SECTION,
  DEPENDENCY_SECTION,
  SHARED_SECTION,
  DEVIATION_SECTION,
];
const BLOCK_FIELDS: Record<string, string[]> = {
  RU: ["이름", "출처"],
  DT: ["대상", "출처"],
  ST: ["대상", "상태 목록", "처음 상태", "출처", "표에 없는 전환"],
  UI: ["화면 이름", "시안", "출처", "빈 상태", "오류 상태"],
  DC: ["출처", "선택지", "고른 것", "이유"],
};
const CONTRACT_FIELDS = ["경계", "출처", "모양", "오류"];
const BLOCK_ID = /^(RU|DT|ST|UI|DC)\d+$/;
const CONTRACT_ID = /^CT\d+$/;
const EXAMPLE_BLOCKS = ["RU", "DT"];
const ID_TOKEN = /[A-Z]+\d+(?:\.\d+)*/g;
const DIGIT = /\d/;
const EMPTY_MARK = /^(?:-\s+)?없음\.?$/;
const TOP_ITEM = /^-\s+(.*)$/;
const FENCE = /^\s*(```|~~~)/;
const PLACEMENT =
  /^새\s+(화면|대화상자|API|실행 파일|공개 입구)\s+(\S+?)\s*[:：]\s*(.*)$/;
const BACKTICK = /`([^`]+)`/;
const CONVENTION_MARK = /컨벤션\s*[:：]\s*(CV\d+(?:\s*,\s*CV\d+)*|없음)/;
const CONVENTION_ID = /CV\d+/g;
const REASON = /이유\s*[:：]\s*\S/;
const MIGRATION_FIELD = "옮기는 방법";
const AFFECTED_FIELD = "영향받는 입구";
const SHAPE_FIELD = "바뀌는 모양";
const CHOSEN_FIELD = "고른 것";
const LEGACY_REASON =
  "이 작업은 설계 단계가 없던 엔진으로 시작했다. 이 검사를 하지 않았다.";
// Next.js 앱 라우터에서 이름만 보고 입구로 아는 파일이다. page는 화면이고 route는 API다.
const NEXT_APP_DIR = "app";
const NEXT_ENTRY = /^(page|route)\.(?:tsx|ts|jsx|js|mjs|mdx)$/;
// 저장하거나 주고받는 데이터의 모양을 정하는 파일이다. 이 파일이 바뀌면 "데이터"가 없음일 수 없다.
const SCHEMA_FILE =
  /(?:\.prisma|\.graphql|\.gql|\.proto|\.avsc|\.sql|\.schema\.json)$|(?:^|\/)(?:schema\.[A-Za-z]+|(?:openapi|swagger)\.(?:json|ya?ml))$|(?:^|\/)migrations?\//;
const SCHEMA_SKIPPED = ["docs/", "node_modules/"];

export type DesignFormatRun = {
  id: string;
  builtin: "design-format";
  passed: boolean;
  skipped?: true;
  exitCode: null;
  timedOut: false;
  error: null;
  required: boolean;
  conditions: Condition[];
  contract: boolean;
  documents: { design: string; contract: string };
  problems: Problem[];
  reason: string;
  next: string;
};

export type DeclaredChangesRun = {
  id: string;
  builtin: "declared-changes";
  passed: boolean;
  skipped?: true;
  exitCode: null;
  timedOut: false;
  error: null;
  problems: string[];
  notChecked: string[];
  reason: string;
  next: string;
};

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function isInside(path: string): boolean {
  return path !== ".." && !path.startsWith("../") && !isAbsolute(path);
}

// 설계 단계가 있는 엔진으로 시작한 작업이다. 이전 작업은 단계 목록에 설계 단계가 없다.
export function isDesignWork(state: WorkState): boolean {
  return state.stages.some((stage) => stage.id === DESIGN_STAGE);
}

// 이 작업이 쓰는 문서의 경로다. 이전 작업에는 설계 문서와 계약 문서가 없다.
export function workDocuments(state: WorkState): Record<string, string> {
  const { requirements, stories, design, contract } = documentPaths(state.id);
  return isDesignWork(state)
    ? { requirements, stories, design, contract }
    : { requirements, stories };
}

// 승인에 묶는 문서다. 설계 단계가 있는 작업은 컨벤션 문서도 묶는다. 첫 작업이 컨벤션 문서를 만들고 요구사항과 함께 승인받는다.
export function approvalDocuments(
  root: string,
  state: WorkState,
): DocumentRef[] {
  return hashDocuments(
    root,
    state.id,
    isDesignWork(state) ? [CONVENTIONS_FILE] : [],
  );
}

function entranceText(entrance: Entrance): string {
  return entrance.kind === "existing"
    ? `바꿈 ${entrance.ref}`
    : `새 ${entrance.type} ${entrance.name}`;
}

// 엔진이 설계 단계를 열지 정한다. 네 조건 가운데 하나라도 걸리면 연다.
export function designConditions(declared: Declaration | null): Condition[] {
  if (declared === null) return [];
  const created = declared.entrances.filter((item) => item.kind === "new");
  const changed = declared.entrances.filter((item) => item.kind === "existing");
  const conditions: Condition[] = [];
  if (created.length > 0) {
    conditions.push({
      id: 1,
      reason: `새 입구가 있다: ${created.map(entranceText).join(", ")}.`,
    });
  }
  if (declared.data.length > 0) {
    conditions.push({
      id: 2,
      reason: `모양이 바뀌는 데이터가 있다: ${declared.data.join(", ")}.`,
    });
  }
  if (declared.dependencies.length > 0) {
    conditions.push({
      id: 3,
      reason: `새 의존성이 있다: ${declared.dependencies.join(", ")}.`,
    });
  }
  if (changed.length >= 2) {
    conditions.push({
      id: 4,
      reason: `기존 입구 ${changed.length}개를 바꾼다: ${changed.map((item) => (item.kind === "existing" ? item.ref : "")).join(", ")}.`,
    });
  }
  return conditions;
}

// 계약 문서는 데이터의 모양이 바뀌거나, 기존 입구 둘 이상이 함께 쓰는 코드를 바꾸거나, 새 API가 있을 때 쓴다.
export function needsContract(declared: Declaration | null): boolean {
  if (declared === null) return false;
  const conditions = designConditions(declared).map((item) => item.id);
  return (
    conditions.includes(2) ||
    conditions.includes(4) ||
    declared.entrances.some(
      (item) => item.kind === "new" && item.type === "API",
    )
  );
}

export function skipReason(): string {
  return '"바뀌는 곳"이 설계의 네 조건에 걸리지 않았다. 새 입구가 없고, 데이터의 모양이 바뀌지 않고, 새 의존성이 없고, 바꾸는 기존 입구가 1개 이하다.';
}

// 주소나 이름을 기능 지도의 파일 이름으로 바꾼다. "/"는 index, "/orders/[id]"는 orders-id다.
export function mapNameOf(name: string): string {
  const parts = name
    .replace(/^\.?\/+|\/+$/g, "")
    .split("/")
    .map((part) =>
      part
        .replace(/^\[+(?:\.\.\.)?|\]+$/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, ""),
    )
    .filter((part) => part !== "");
  return parts.length === 0 ? "index" : parts.join("-");
}

// 이 작업이 만든 기능 지도의 이름이다. 지도의 "바꾼 작업"에 이 작업 ID가 있고, 작업을 시작할 때 없던 지도다.
// 시작할 때 있었는지는 비교 기준(workBase)에 그 파일이 있는지로 정한다. 작업 중에 받아 온 지도도 있던 것이 된다. 시작할 때 커밋하지 않은 채 있던 파일은 있던 것으로 친다.
// 시작 커밋을 모르면 "바꾼 작업"에 이 작업 ID만 있는 지도를 이 작업이 만든 것으로 본다.
export function mapsCreatedBy(
  maps: { name: string; path: string; works: string[] }[],
  root: string,
  state: WorkState,
): Set<string> {
  const base = workBase(root, state).point;
  const dirty = new Set(state.dirty ?? []);
  return new Set(
    maps
      .filter((map) => {
        if (!map.works.includes(state.id)) return false;
        if (base === null) {
          return map.works.every((work) => work === state.id);
        }
        return !dirty.has(map.path) && fileAt(root, base, map.path) === null;
      })
      .map((map) => map.name),
  );
}

// "바뀌는 곳"의 입구가 가리키는 지도와 파일이 있는지 본다. 형식 검사에 더하는 문제다.
// 이 작업이 만든 지도는 이미 있던 지도로 보지 않는다. 기능 지도 단계가 새 입구의 지도를 쓴 뒤에도 선언이 그대로 통과해야 한다.
export function checkDeclaredEntrances(
  root: string,
  state: WorkState,
  declared: Declaration,
): Problem[] {
  const file = documentPaths(state.id).requirements;
  const line = declared.fieldLines.entrances;
  const problems: Problem[] = [];
  const report = (message: string) =>
    problems.push({ file, line, rule: CHANGES_SECTION, message });
  const maps = listEntrances(root);
  const known = new Set(maps.map((map) => map.name));
  const created = mapsCreatedBy(maps, root, state);
  const mapOfEntry = new Map<string, string>();
  for (const map of maps) {
    if (created.has(map.name)) continue;
    for (const entry of map.entries) mapOfEntry.set(entry, map.name);
  }
  for (const entrance of declared.entrances) {
    if (entrance.kind === "existing") {
      const ref = entrance.ref;
      if (MAP_NAME.test(ref)) {
        if (!known.has(ref)) {
          report(
            `기능 지도가 없다: ${FEATURES_DIR}/${ref}.md. 지도가 있는 입구는 지도의 파일 이름에서 .md를 뺀 이름을 쓰고, 지도가 없는 입구는 입구 파일의 경로를 쓴다.`,
          );
        }
        continue;
      }
      const path = posix.normalize(ref);
      if (!isInside(path) || !existsSync(join(root, path))) {
        report(
          `입구 파일이 없다: ${ref}. 프로젝트 안에 있는 입구 파일의 경로를 쓴다.`,
        );
        continue;
      }
      const owner = mapOfEntry.get(path);
      if (owner !== undefined) {
        report(
          `${ref}는 기능 지도 ${owner}의 입구 파일이다. "바꿈 ${owner}"로 쓴다.`,
        );
      }
      continue;
    }
    if (
      (entrance.type === "화면" ||
        entrance.type === "API" ||
        entrance.type === "대화상자") &&
      known.has(mapNameOf(entrance.name)) &&
      !created.has(mapNameOf(entrance.name))
    ) {
      const name = mapNameOf(entrance.name);
      report(
        `이미 기능 지도가 있는 입구다: ${FEATURES_DIR}/${name}.md. 기존 입구를 바꾸면 "바꿈 ${name}"으로 쓴다.`,
      );
    }
  }
  return problems;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// package.json의 bin과 exports에서 공개하는 이름이다.
function publicNames(data: Record<string, unknown>): {
  bin: string[];
  exports: string[];
} {
  const name = typeof data.name === "string" ? data.name : ".";
  const bin =
    typeof data.bin === "string"
      ? [name.replace(/^@[^/]+\//, "")]
      : isRecord(data.bin)
        ? Object.keys(data.bin)
        : [];
  const keys = isRecord(data.exports) ? Object.keys(data.exports) : [];
  const exports =
    typeof data.exports === "string" || Array.isArray(data.exports)
      ? ["."]
      : keys.length > 0 && keys.every((key) => key.startsWith("."))
        ? keys
        : keys.length > 0
          ? ["."]
          : [];
  return { bin: bin.sort(), exports: exports.sort() };
}

type PackageNames = Pick<ProjectSnapshot, "dependencies" | "bin" | "exports">;

function packageNames(text: string): PackageNames {
  const data = parseJson(text);
  if (!isRecord(data)) return { dependencies: null, bin: [], exports: [] };
  const dependencies = isRecord(data.dependencies)
    ? Object.keys(data.dependencies).sort()
    : [];
  return { dependencies, ...publicNames(data) };
}

function readPackage(root: string): PackageNames {
  try {
    return packageNames(readFileSync(join(root, PACKAGE_FILE), "utf8"));
  } catch {
    return packageNames("");
  }
}

// 작업을 시작할 때의 프로젝트 상태다. 개발 뒤에 지금 상태와 비교한다.
export function projectSnapshot(root: string): ProjectSnapshot {
  return {
    ...readPackage(root),
    productCode: hasProductCode(root),
    conventions: hashFile(root, CONVENTIONS_FILE),
  };
}

// 지금 상태와 비교할 프로젝트 상태다. 작업을 시작할 때의 상태에, 그 뒤 기본 브랜치에서 받아 온 변경을 더한다.
function projectBefore(root: string, state: WorkState): ProjectSnapshot | null {
  const { project, base } = state;
  const { point } = workBase(root, state);
  if (project === null || base === null || point === null || point === base) {
    return project;
  }
  const merged = packageNames(fileAt(root, point, PACKAGE_FILE) ?? "");
  const conventions = fileAt(root, point, CONVENTIONS_FILE);
  return {
    ...project,
    dependencies: [
      ...(project.dependencies ?? []),
      ...(merged.dependencies ?? []),
    ],
    bin: [...project.bin, ...merged.bin],
    exports: [...project.exports, ...merged.exports],
    conventions:
      conventions === fileAt(root, base, CONVENTIONS_FILE)
        ? project.conventions
        : conventions === null
          ? null
          : hashText(conventions),
  };
}

// 설계 문서와 계약 문서의 줄을 섹션과 블록으로 나눈다.
type Block = { id: string; prefix: string; line: number; body: Line[] };

function readBlocks(
  section: Section,
  report: Report,
  pattern: RegExp,
  where: string,
): { lead: Line[]; blocks: Block[] } {
  const { head, sections } = split(section.body, 3);
  const blocks: Block[] = [];
  for (const part of sections) {
    if (!pattern.test(part.title)) {
      report(
        part.line,
        "블록",
        `정해진 블록 제목이 아니다: "### ${part.title}". ${where}`,
      );
      continue;
    }
    blocks.push({
      id: part.title,
      prefix: part.title.replace(/\d+$/, ""),
      line: part.line,
      body: part.body,
    });
  }
  return { lead: head, blocks };
}

function idsIn(value: string): string[] {
  return [...value.matchAll(ID_TOKEN)].map((match) => match[0]);
}

function checkSource(
  block: Block,
  fields: Map<string, Field>,
  known: Set<string>,
  report: Report,
): void {
  const source = fields.get("출처");
  if (!isFilled(source)) return;
  const ids = idsIn(fieldText(source));
  if (ids.length === 0) {
    report(
      source.line,
      "출처",
      `${block.id}의 출처에 ID가 없다. 요구사항 문서나 스토리 문서의 ID(FR1, AC1.1.1)를 쓴다.`,
    );
  }
  for (const id of ids) {
    if (!known.has(id)) {
      report(
        source.line,
        "출처",
        `${block.id}의 출처 ${id}가 요구사항 문서와 스토리 문서에 없다. 있는 ID를 쓴다.`,
      );
    }
  }
}

function checkBlockFields(
  block: Block,
  required: string[],
  known: Set<string>,
  report: Report,
): Map<string, Field> {
  const fields = parseFields(block.body);
  for (const name of required) {
    if (!isFilled(fields.get(name))) {
      report(
        block.line,
        "블록",
        `${block.id}에 "${name}" 칸이 없거나 비어 있다. "- ${name}: 값" 형식으로 쓴다.`,
      );
    }
  }
  checkSource(block, fields, known, report);
  return fields;
}

function hasNumber(block: Block): boolean {
  return block.body.some((line) => {
    const text = line.text.trim();
    if (/^-\s+(?:출처|예시)\s*[:：]/.test(text)) return false;
    return DIGIT.test(text.replace(ID_TOKEN, ""));
  });
}

function sectionLines(section: Section | undefined): Line[] {
  return section === undefined ? [] : split(section.body, 3).head;
}

function declaredNew(
  declared: Declaration,
): Extract<Entrance, { kind: "new" }>[] {
  return declared.entrances.flatMap((item) =>
    item.kind === "new" ? [item] : [],
  );
}

function declaredExisting(declared: Declaration): string[] {
  return declared.entrances.flatMap((item) =>
    item.kind === "existing" ? [item.ref] : [],
  );
}

function firstWord(value: string): string {
  return (value.replaceAll("`", "").trim().split(/\s+/)[0] ?? "").trim();
}

function checkNewEntrances(
  section: Section,
  declared: Declaration,
  blocks: Block[],
  conventionIds: Set<string> | null,
  report: Report,
): void {
  const expected = declaredNew(declared);
  const seen = new Set<string>();
  for (const line of sectionLines(section)) {
    const item = TOP_ITEM.exec(line.text);
    if (item === null) continue;
    const placement = PLACEMENT.exec((item[1] ?? "").trim());
    if (placement === null) {
      report(
        line.number,
        NEW_ENTRANCE_SECTION,
        '새 입구의 줄은 "- 새 화면 /orders/new: `src/app/orders/new/page.tsx`. 컨벤션: CV3" 형식으로 쓴다. 입구는 "바뀌는 곳"에 쓴 그대로 쓴다.',
      );
      continue;
    }
    const key = `${placement[1]} ${placement[2]}`;
    const value = placement[3] ?? "";
    if (
      !expected.some((entrance) => `${entrance.type} ${entrance.name}` === key)
    ) {
      report(
        line.number,
        NEW_ENTRANCE_SECTION,
        `"바뀌는 곳"에 없는 새 입구다: 새 ${key}. "바뀌는 곳"에 더하거나 이 줄을 지운다.`,
      );
    }
    seen.add(key);
    if (!BACKTICK.test(value)) {
      report(
        line.number,
        NEW_ENTRANCE_SECTION,
        `새 ${key}의 파일 경로가 없다. 만들 파일의 경로를 백틱으로 감싸 쓴다.`,
      );
    }
    const convention = CONVENTION_MARK.exec(value);
    if (convention === null) {
      report(
        line.number,
        NEW_ENTRANCE_SECTION,
        `새 ${key}의 줄 끝에 "컨벤션: CV3"처럼 따른 컨벤션의 ID를 쓴다. 따를 줄이 없으면 "컨벤션: 없음"을 쓴다.`,
      );
      continue;
    }
    for (const id of (convention[1] ?? "").match(CONVENTION_ID) ?? []) {
      if (conventionIds === null || !conventionIds.has(id)) {
        report(
          line.number,
          NEW_ENTRANCE_SECTION,
          `${id}가 ${CONVENTIONS_FILE}에 없다. 있는 컨벤션의 ID를 쓴다.`,
        );
      }
    }
  }
  for (const entrance of expected) {
    const key = `${entrance.type} ${entrance.name}`;
    if (!seen.has(key)) {
      report(
        section.line,
        NEW_ENTRANCE_SECTION,
        `"바뀌는 곳"의 새 ${key}가 어느 파일에 생기는지 쓰지 않았다. "- 새 ${key}: \`<파일 경로>\`. 컨벤션: <CV ID>" 줄을 쓴다.`,
      );
    }
  }
  const screens = expected.filter(
    (entrance) => entrance.type === "화면" || entrance.type === "대화상자",
  );
  if (screens.length > 0 && !blocks.some((block) => block.prefix === "UI")) {
    report(
      section.line,
      NEW_ENTRANCE_SECTION,
      `새 화면이나 대화상자가 있다. "${NEW_ENTRANCE_SECTION}"에 화면 블록(### UI1)을 하나 이상 쓴다.`,
    );
  }
}

function checkData(section: Section, blocks: Block[], report: Report): void {
  const fields = parseFields(sectionLines(section));
  if (!isFilled(fields.get(MIGRATION_FIELD))) {
    report(
      section.line,
      DATA_SECTION,
      `"- ${MIGRATION_FIELD}:" 줄이 없거나 비어 있다. 이미 저장된 데이터를 새 모양으로 옮기는 방법을 쓴다. 옮길 데이터가 없으면 "없음"과 이유를 쓴다.`,
    );
  }
  if (!blocks.some((block) => block.prefix === "DT")) {
    report(
      section.line,
      DATA_SECTION,
      `"${DATA_SECTION}"에 데이터 블록(### DT1)을 하나 이상 쓴다.`,
    );
  }
}

function checkDependencies(
  section: Section,
  declared: Declaration,
  blocks: Block[],
  chosen: string[],
  report: Report,
): void {
  if (!blocks.some((block) => block.prefix === "DC")) {
    report(
      section.line,
      DEPENDENCY_SECTION,
      `"${DEPENDENCY_SECTION}"에 결정 블록(### DC1)을 하나 이상 쓴다.`,
    );
    return;
  }
  for (const dependency of declared.dependencies) {
    const name = firstWord(dependency);
    if (!chosen.some((value) => value.replaceAll("`", "").includes(name))) {
      report(
        section.line,
        DEPENDENCY_SECTION,
        `"바뀌는 곳"의 새 의존성 ${name}을 고른 결정 블록이 없다. 결정 블록의 "고른 것"에 ${name}을 쓴다.`,
      );
    }
  }
}

function checkShared(
  section: Section,
  declared: Declaration,
  report: Report,
): void {
  const fields = parseFields(sectionLines(section));
  const affected = fields.get(AFFECTED_FIELD);
  if (!isFilled(affected)) {
    report(
      section.line,
      SHARED_SECTION,
      `"- ${AFFECTED_FIELD}:" 줄이 없거나 비어 있다. "바뀌는 곳"에서 바꾸는 기존 입구를 모두 쓴다.`,
    );
  } else {
    const text = fieldText(affected).replaceAll("`", "");
    const missing = declaredExisting(declared).filter(
      (ref) => !text.includes(ref),
    );
    if (missing.length > 0) {
      report(
        affected.line,
        SHARED_SECTION,
        `"${AFFECTED_FIELD}"에 "바뀌는 곳"의 기존 입구가 빠졌다: ${missing.join(", ")}.`,
      );
    }
  }
  if (!isFilled(fields.get(SHAPE_FIELD))) {
    report(
      section.line,
      SHARED_SECTION,
      `"- ${SHAPE_FIELD}:" 줄이 없거나 비어 있다. 여러 입구가 함께 쓰는 코드의 함수, 컴포넌트, 자료의 모양이 어떻게 바뀌는지 쓴다.`,
    );
  }
}

// "컨벤션과 다른 점"의 항목이다. 없음이면 빈 목록이다.
function checkDeviations(
  section: Section,
  conventionIds: Set<string> | null,
  report: Report,
): string[] {
  const lines = sectionLines(section).filter((line) => line.text.trim() !== "");
  if (lines.length === 1 && EMPTY_MARK.test(lines[0]?.text.trim() ?? "")) {
    return [];
  }
  const items: string[] = [];
  for (const line of lines) {
    const item = TOP_ITEM.exec(line.text);
    if (item === null) continue;
    const text = (item[1] ?? "").trim();
    items.push(text);
    if (!REASON.test(text)) {
      report(
        line.number,
        DEVIATION_SECTION,
        '컨벤션과 다르게 하는 것마다 같은 줄에 "이유:"를 쓴다. 예: "- CV4와 달리 폼 상태를 useReducer로 둔다. 이유: …"',
      );
    }
    for (const id of text.match(CONVENTION_ID) ?? []) {
      if (conventionIds === null || !conventionIds.has(id)) {
        report(
          line.number,
          DEVIATION_SECTION,
          `${id}가 ${CONVENTIONS_FILE}에 없다. 있는 컨벤션의 ID를 쓴다.`,
        );
      }
    }
  }
  if (items.length === 0) {
    report(
      section.line,
      DEVIATION_SECTION,
      `"${DEVIATION_SECTION}"에는 "없음"을 쓰거나 다르게 하는 것을 "- "로 시작하는 줄에 하나씩 쓴다.`,
    );
  }
  return items;
}

function checkTitle(head: Line[], report: Report, title: string): void {
  if (!head.some((line) => headingOf(line)?.level === 1)) {
    report(1, "섹션", `첫 줄에 "# ${title}"을 쓴다.`);
  }
}

function inspectDesign(
  root: string,
  path: string,
  declared: Declaration,
  conditions: Condition[],
  known: Set<string>,
  conventionIds: Set<string> | null,
  conventionsChanged: boolean,
  report: Report,
): void {
  const { head, sections } = split(readLines(join(root, path)), 2);
  checkTitle(head, report, "<작업 제목> 설계");
  const triggered = new Set(
    conditions.map((item) => CONDITION_SECTIONS[item.id]),
  );
  const required = [
    ...DESIGN_SECTIONS.filter((name) => triggered.has(name)),
    DEVIATION_SECTION,
  ];
  const byTitle = new Map<string, Section>();
  for (const section of sections) {
    if (!DESIGN_SECTIONS.includes(section.title)) {
      report(
        section.line,
        "섹션",
        `정해진 섹션이 아니다: "## ${section.title}". 설계 문서의 섹션은 ${DESIGN_SECTIONS.join(", ")} 중 이 작업의 조건에 걸린 것과 "${DEVIATION_SECTION}"이다.`,
      );
      continue;
    }
    if (byTitle.has(section.title)) {
      report(
        section.line,
        "섹션",
        `섹션이 두 번 나온다: "## ${section.title}".`,
      );
      continue;
    }
    byTitle.set(section.title, section);
    if (!required.includes(section.title)) {
      const id = (Object.entries(CONDITION_SECTIONS).find(
        ([, name]) => name === section.title,
      ) ?? ["?"])[0];
      report(
        section.line,
        "섹션",
        `"바뀌는 곳"이 조건 ${id}에 걸리지 않았다. "## ${section.title}" 섹션을 지운다. 걸린 조건의 섹션만 쓴다.`,
      );
    } else if (isBlank(section.body)) {
      report(section.line, "섹션", `"## ${section.title}" 섹션이 비어 있다.`);
    }
  }
  for (const name of required) {
    if (!byTitle.has(name)) {
      const reason = conditions.find(
        (item) => CONDITION_SECTIONS[item.id] === name,
      )?.reason;
      report(
        1,
        "섹션",
        reason === undefined
          ? `"## ${name}" 섹션이 없다. 다른 점이 없으면 "없음"을 쓴다.`
          : `"## ${name}" 섹션이 없다. ${reason}`,
      );
    }
  }
  const order = sections
    .map((section) => section.title)
    .filter((title) => DESIGN_SECTIONS.includes(title));
  const expected = DESIGN_SECTIONS.filter((title) => order.includes(title));
  if ([...new Set(order)].some((title, index) => title !== expected[index])) {
    report(
      1,
      "섹션",
      `섹션의 순서가 다르다. ${required.join(", ")}의 순서로 쓴다.`,
    );
  }

  const ids: { id: string; line: number }[] = [];
  const chosen: string[] = [];
  const where = `블록 제목은 ${Object.keys(BLOCK_FIELDS).join(", ")} 중 하나와 번호다. 예: "### UI1"`;
  for (const section of byTitle.values()) {
    const { blocks } = readBlocks(section, report, BLOCK_ID, where);
    for (const block of blocks) {
      ids.push({ id: block.id, line: block.line });
      const fields = checkBlockFields(
        block,
        BLOCK_FIELDS[block.prefix] ?? [],
        known,
        report,
      );
      if (block.prefix === "DC")
        chosen.push(fieldText(fields.get(CHOSEN_FIELD)));
      if (
        EXAMPLE_BLOCKS.includes(block.prefix) &&
        hasNumber(block) &&
        !isFilled(fields.get("예시"))
      ) {
        report(
          block.line,
          "블록",
          `${block.id}에 수치가 있다. 경계값을 쓴 예시를 "- 예시:" 칸에 쓴다.`,
        );
      }
    }
    if (section.title === NEW_ENTRANCE_SECTION) {
      checkNewEntrances(section, declared, blocks, conventionIds, report);
    } else if (section.title === DATA_SECTION) {
      checkData(section, blocks, report);
    } else if (section.title === DEPENDENCY_SECTION) {
      checkDependencies(section, declared, blocks, chosen, report);
    } else if (section.title === SHARED_SECTION) {
      checkShared(section, declared, report);
    }
  }
  reportDuplicates(ids, report);
  const deviation = byTitle.get(DEVIATION_SECTION);
  if (deviation !== undefined && !isBlank(deviation.body)) {
    const items = checkDeviations(deviation, conventionIds, report);
    if (conventionsChanged && items.length === 0) {
      report(
        deviation.line,
        DEVIATION_SECTION,
        `이 작업이 ${CONVENTIONS_FILE}을 바꿨다. "${DEVIATION_SECTION}"에 바꾼 줄과 이유를 쓴다. 컨벤션을 바꾸지 않을 거면 ${CONVENTIONS_FILE}을 되돌린다.`,
      );
    }
  }
}

// 코드 블록은 readLines가 빼므로 원문에서 코드 블록이 시작하는 줄 번호를 따로 찾는다.
function fenceStarts(file: string): number[] {
  const starts: number[] = [];
  let open = false;
  readFileSync(file, "utf8")
    .split(/\r?\n/)
    .forEach((text, index) => {
      if (!FENCE.test(text)) return;
      if (!open) starts.push(index + 1);
      open = !open;
    });
  return starts;
}

function inspectContract(
  root: string,
  path: string,
  declared: Declaration,
  known: Set<string>,
  report: Report,
): void {
  const file = join(root, path);
  const { head, sections } = split(readLines(file), 2);
  checkTitle(head, report, "<작업 제목> 계약");
  const fences = fenceStarts(file);
  const blocks = sections.filter((section) => {
    if (CONTRACT_ID.test(section.title)) return true;
    report(
      section.line,
      "블록",
      `정해진 블록 제목이 아니다: "## ${section.title}". 계약 문서에는 "## CT1"처럼 계약 블록만 쓴다.`,
    );
    return false;
  });
  if (blocks.length === 0) {
    report(1, "블록", '계약 블록이 없다. "## CT1" 블록을 하나 이상 쓴다.');
  }
  const boundaries: string[] = [];
  blocks.forEach((section, index) => {
    const block: Block = {
      id: section.title,
      prefix: "CT",
      line: section.line,
      body: section.body,
    };
    const fields = parseFields(section.body);
    const end = blocks[index + 1]?.line ?? Number.POSITIVE_INFINITY;
    const fenced = fences.some((line) => line > section.line && line < end);
    for (const name of CONTRACT_FIELDS) {
      const filled = isFilled(fields.get(name));
      if (filled || (name === "모양" && fields.has(name) && fenced)) continue;
      report(
        section.line,
        "블록",
        `${section.title}에 "${name}" 칸이 없거나 비어 있다. "- ${name}: 값" 형식으로 쓴다.${name === "모양" ? ' 모양은 "- 모양:" 줄 아래에 코드 블록으로 써도 된다.' : ""}`,
      );
    }
    checkSource(block, fields, known, report);
    boundaries.push(fieldText(fields.get("경계")));
  });
  reportDuplicates(
    blocks.map((section) => ({ id: section.title, line: section.line })),
    report,
  );
  for (const entrance of declaredNew(declared)) {
    if (entrance.type !== "API") continue;
    if (!boundaries.some((value) => value.includes(entrance.name))) {
      report(
        1,
        "블록",
        `새 API ${entrance.name}의 계약 블록이 없다. 계약 블록의 "경계"에 ${entrance.name}을 쓴다.`,
      );
    }
  }
}

function legacyRun<T extends { id: string }>(
  base: T,
): T & {
  passed: true;
  skipped: true;
  reason: string;
  next: string;
} {
  return {
    ...base,
    passed: true,
    skipped: true,
    reason: LEGACY_REASON,
    next: "",
  };
}

function conventionsChangedSince(root: string, state: WorkState): boolean {
  const before = projectBefore(root, state)?.conventions ?? null;
  return before !== null && hashFile(root, CONVENTIONS_FILE) !== before;
}

// 설계 문서와 계약 문서의 형식을 본다. 걸린 조건마다 섹션이 있는지, 블록의 출처가 있는 ID인지 본다.
export function checkDesign(
  root: string,
  state: WorkState,
  id: string,
): DesignFormatRun {
  const paths = documentPaths(state.id);
  const base = {
    id,
    builtin: "design-format" as const,
    exitCode: null,
    timedOut: false as const,
    error: null,
    documents: { design: paths.design, contract: paths.contract },
  };
  if (!isDesignWork(state)) {
    return legacyRun({
      ...base,
      required: false,
      conditions: [],
      contract: false,
      problems: [],
    });
  }
  const references = readSpecReferences(root, state.id);
  const declared = references?.declared ?? null;
  if (references === null || declared === null) {
    return {
      ...base,
      passed: false,
      required: false,
      conditions: [],
      contract: false,
      problems: [],
      reason: `요구사항 문서의 "${CHANGES_SECTION}"을 읽지 못해서 설계 문서가 필요한지 정하지 못했다.`,
      next: `spec-format 검사의 문제를 먼저 고친다. 요구사항 문서에 "## ${CHANGES_SECTION}" 섹션과 세 줄을 쓴다.`,
    };
  }
  const conditions = designConditions(declared);
  const contract = needsContract(declared);
  const changed = conventionsChangedSince(root, state);
  const problems: Problem[] = [];
  const reporter =
    (file: string): Report =>
    (line, rule, message) =>
      problems.push({ file, line, rule, message });
  const conventionIds = readConventions(root)?.ids ?? null;
  const designWritten = isFile(join(root, paths.design));
  if (designWritten) {
    inspectDesign(
      root,
      paths.design,
      declared,
      conditions,
      references.ids,
      conventionIds,
      changed,
      reporter(paths.design),
    );
  } else if (conditions.length > 0) {
    reporter(paths.design)(
      1,
      "파일",
      `설계 문서가 없다. 걸린 조건: ${conditions.map((item) => item.reason).join(" ")} 설계 단계 지시문대로 이 경로에 설계 문서를 쓴다.`,
    );
  } else if (changed) {
    reporter(paths.design)(
      1,
      "파일",
      `이 작업이 ${CONVENTIONS_FILE}을 바꿨다. 이 경로에 설계 문서를 쓰고 "## ${DEVIATION_SECTION}"에 바꾼 줄과 이유를 쓴다. 컨벤션을 바꾸지 않을 거면 ${CONVENTIONS_FILE}을 되돌린다.`,
    );
  }
  const contractWritten = isFile(join(root, paths.contract));
  if (contract && !contractWritten) {
    reporter(paths.contract)(
      1,
      "파일",
      "계약 문서가 없다. 데이터의 모양이 바뀌거나, 기존 입구 둘 이상을 바꾸거나, 새 API가 있으면 이 경로에 계약 문서를 쓴다.",
    );
  } else if (!contract && contractWritten) {
    reporter(paths.contract)(
      1,
      "파일",
      "이 작업은 계약 문서를 쓰지 않는다. 데이터의 모양이 바뀌지 않고, 바꾸는 기존 입구가 1개 이하이고, 새 API가 없다. 파일을 지운다.",
    );
  } else if (contractWritten) {
    inspectContract(
      root,
      paths.contract,
      declared,
      references.ids,
      reporter(paths.contract),
    );
  }
  problems.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  const passed = problems.length === 0;
  const required = conditions.length > 0 || changed;
  return {
    ...base,
    passed,
    required,
    conditions,
    contract,
    problems,
    reason: passed
      ? required
        ? "설계 문서가 걸린 조건의 섹션을 모두 갖췄고 형식을 지킨다."
        : designWritten
          ? '설계의 조건에 걸리지 않았다. 설계 문서는 "컨벤션과 다른 점"만 본다.'
          : "설계의 조건에 걸리지 않아서 설계 문서가 필요하지 않다."
      : `설계 문서와 계약 문서에서 문제 ${problems.length}개를 찾았다.`,
    next: passed
      ? ""
      : "problems의 문제를 문서에서 고친다. 문제마다 파일과 줄 번호가 있다.",
  };
}

// Next.js 앱 라우터의 page와 route 파일이면 주소와 종류를 돌려준다.
function nextEntrance(
  path: string,
): { type: "화면" | "API"; route: string } | null {
  const parts = path.split("/");
  const name = parts.pop() ?? "";
  const kind = NEXT_ENTRY.exec(name)?.[1];
  const app = parts.lastIndexOf(NEXT_APP_DIR);
  if (kind === undefined || app === -1) return null;
  const segments = parts.slice(app + 1);
  // _로 시작하는 폴더는 주소가 되지 않는다.
  if (segments.some((segment) => segment.startsWith("_"))) return null;
  const route = segments.filter(
    (segment) =>
      !(segment.startsWith("(") && segment.endsWith(")")) &&
      !segment.startsWith("@"),
  );
  return {
    type: kind === "page" ? "화면" : "API",
    route: `/${route.join("/")}`,
  };
}

function isSchemaFile(path: string): boolean {
  return (
    SCHEMA_FILE.test(path) &&
    !isTestFile(path) &&
    !SCHEMA_SKIPPED.some((dir) => path.startsWith(dir)) &&
    !path.split("/").some((part) => part.startsWith("."))
  );
}

// 개발한 뒤의 실제 변경을 "바뀌는 곳"과 비교한다. 선언하지 않은 입구, 새 입구 파일, 새 의존성, 스키마 파일의 변경을 찾는다.
export function checkDeclaredChanges(
  root: string,
  state: WorkState,
  id: string,
  changedFiles: string[] | null,
): DeclaredChangesRun {
  const base = {
    id,
    builtin: "declared-changes" as const,
    exitCode: null,
    timedOut: false as const,
    error: null,
  };
  const project = projectBefore(root, state);
  if (!isDesignWork(state) || project === null) {
    return legacyRun({ ...base, problems: [], notChecked: [] });
  }
  const declared = readSpecReferences(root, state.id)?.declared ?? null;
  if (declared === null) {
    return {
      ...base,
      passed: false,
      problems: [],
      notChecked: [],
      reason: `요구사항 문서의 "${CHANGES_SECTION}"을 읽지 못해서 실제 변경과 비교하지 못했다.`,
      next: "spec-format 검사의 문제를 먼저 고친다.",
    };
  }
  const problems: string[] = [];
  const notChecked: string[] = [];
  const point = workBase(root, state).point;
  const fix = "다시 승인받는다";
  const existing = new Set(declaredExisting(declared));
  const created = declaredNew(declared);

  if (changedFiles === null) {
    notChecked.push(
      "이 작업에서 바뀐 파일을 알 수 없어서 선언하지 않은 입구, 새 입구 파일, 스키마 파일은 비교하지 못했다. git 저장소가 아니거나 작업을 시작한 커밋을 모른다.",
    );
  } else {
    const current = changedFiles.filter((path) => isFile(join(root, path)));
    const reached = mapsReaching(root, current);
    // 이 작업이 만든 지도는 새 입구나, 지도가 없던 기존 입구(경로로 선언한 입구)의 지도다. 그 선언이 있으면 선언한 입구로 친다.
    const maps = listEntrances(root);
    const made = mapsCreatedBy(maps, root, state);
    const newNames = new Set(created.map((item) => mapNameOf(item.name)));
    const paths = new Set([...existing].map((ref) => posix.normalize(ref)));
    for (const map of maps) {
      if (!made.has(map.name)) continue;
      if (
        newNames.has(map.name) ||
        map.entries.some((entry) => paths.has(entry))
      ) {
        existing.add(map.name);
      }
    }
    const undeclared = new Map<string, string[]>();
    for (const [path, names] of reached) {
      for (const map of names) {
        if (existing.has(map)) continue;
        undeclared.set(map, [...(undeclared.get(map) ?? []), path]);
      }
    }
    for (const [map, files] of [...undeclared].sort()) {
      problems.push(
        made.has(map)
          ? `이 작업이 만든 기능 지도 ${map}의 입구가 "입구"에 없다. 바꾼 파일: ${files.join(", ")}. 이 작업 전에 없던 입구면 "새 <종류> <이름>"을, 지도가 없던 기존 입구면 "바꿈 <입구 파일의 경로>"를 더하고 ${fix}.`
          : `기능 지도 ${map}의 입구에서 닿는 파일을 바꿨는데 "입구"에 "바꿈 ${map}"이 없다. 바꾼 파일: ${files.join(", ")}. 바꿔야 하는 파일이면 "바뀌는 곳"을 고치고 ${fix}. 바꾸지 않아도 되는 파일이면 되돌린다.`,
      );
    }
    for (const path of current) {
      const entrance = nextEntrance(path);
      if (entrance === null) continue;
      if (point !== null && fileAt(root, point, path) !== null) continue;
      const name = mapNameOf(entrance.route);
      const matched = created.some(
        (item) => item.type === entrance.type && mapNameOf(item.name) === name,
      );
      if (!matched) {
        problems.push(
          `새 ${entrance.type} 파일이 생겼는데 "입구"에 없다: ${path}. "입구"에 "새 ${entrance.type} ${entrance.route}"를 더하고 ${fix}.`,
        );
      }
    }
    if (declared.data.length === 0) {
      const schemas = current.filter(isSchemaFile);
      if (schemas.length > 0) {
        problems.push(
          `데이터의 모양을 정하는 파일이 바뀌었는데 "데이터"가 없음이다: ${schemas.join(", ")}. "데이터"에 바뀌는 데이터를 쓰고 ${fix}.`,
        );
      }
    }
  }

  const now = readPackage(root);
  const before = new Set(project.dependencies ?? []);
  const declaredDependencies = new Set(declared.dependencies.map(firstWord));
  const added = (now.dependencies ?? []).filter(
    (name) => !before.has(name) && !declaredDependencies.has(name),
  );
  if (added.length > 0) {
    problems.push(
      `package.json의 dependencies에 새 패키지가 있는데 "의존성"에 없다: ${added.join(", ")}. "의존성"에 더하고 ${fix}. 테스트와 개발에만 쓰는 패키지는 devDependencies에 둔다.`,
    );
  }
  const publicChecks: {
    type: "실행 파일" | "공개 입구";
    now: string[];
    before: string[];
  }[] = [
    { type: "실행 파일", now: now.bin, before: project.bin },
    { type: "공개 입구", now: now.exports, before: project.exports },
  ];
  for (const check of publicChecks) {
    for (const name of check.now) {
      if (check.before.includes(name)) continue;
      const plain = name.replace(/^\.\/?/, "");
      const matched = created.some(
        (item) =>
          item.type === check.type &&
          (item.name === name || item.name.replace(/^\.\/?/, "") === plain),
      );
      if (!matched) {
        problems.push(
          `package.json에 새 ${check.type}가 생겼는데 "입구"에 없다: ${name}. "입구"에 "새 ${check.type} ${name}"을 더하고 ${fix}.`,
        );
      }
    }
  }

  const passed = problems.length === 0;
  return {
    ...base,
    passed,
    problems,
    notChecked,
    reason: passed
      ? `실제 변경이 "${CHANGES_SECTION}"과 맞는다.${notChecked.length > 0 ? " 바뀐 파일을 몰라서 package.json만 비교했다." : ""}`
      : `실제 변경이 "${CHANGES_SECTION}"과 다르다. 문제 ${problems.length}개를 찾았다.`,
    next: passed
      ? ""
      : `problems마다 바꾼 파일을 되돌리거나 요구사항 문서의 "${CHANGES_SECTION}"을 고친다. 문서를 고치고 b58 report를 실행하면 엔진이 승인을 다시 요청한다. 고친 "${CHANGES_SECTION}"이 설계의 조건에 걸리고 설계 문서가 없으면 엔진이 설계 단계를 다시 연다.`,
  };
}

// b58 next와 승인 요청이 주는 설계 단계의 판정이다. 요구사항 문서를 읽지 못하면 required가 null이다.
export function describeDesign(root: string, state: WorkState) {
  if (!isDesignWork(state)) return null;
  const paths = documentPaths(state.id);
  const declared = readSpecReferences(root, state.id)?.declared ?? null;
  const skipped = state.skipped.find((item) => item.stage === DESIGN_STAGE);
  const reopened = state.reopened.filter((item) => item.stage === DESIGN_STAGE);
  if (declared === null) {
    return {
      required: null,
      conditions: [],
      contract: null,
      reason: `요구사항 문서의 "${CHANGES_SECTION}"을 아직 읽지 못했다.`,
      declared: null,
      documents: { design: paths.design, contract: paths.contract },
      skipped: skipped?.reason ?? null,
      reopened: reopened.length,
    };
  }
  const conditions = designConditions(declared);
  return {
    required: conditions.length > 0,
    conditions,
    contract: needsContract(declared),
    reason:
      conditions.length > 0
        ? `조건 ${conditions.map((item) => item.id).join(", ")}에 걸려서 설계 단계를 거친다.`
        : `설계 단계를 건너뛴다. ${skipReason()}`,
    declared: declared.lines,
    documents: { design: paths.design, contract: paths.contract },
    skipped: skipped?.reason ?? null,
    reopened: reopened.length,
  };
}

// 요구사항 단계를 통과한 뒤 설계의 조건에 걸리지 않으면 건너뛸 단계다. 건너뛰지 않으면 null이다.
export function planSkip(
  root: string,
  state: WorkState,
  stage: string,
): string | null {
  if (!isDesignWork(state)) return null;
  const index = state.stages.findIndex((item) => item.id === stage);
  if (state.stages[index + 1]?.id !== DESIGN_STAGE) return null;
  const declared = readSpecReferences(root, state.id)?.declared ?? null;
  if (declared === null || designConditions(declared).length > 0) return null;
  return skipReason();
}

// 설계 단계 뒤의 단계에서 고친 "바뀌는 곳"이 조건에 걸리는데 설계 문서가 없으면 설계 단계를 다시 연다.
export function planReopen(
  root: string,
  state: WorkState,
  stage: string,
  specPassed: boolean,
): { conditions: Condition[]; reason: string } | null {
  if (!isDesignWork(state) || !specPassed) return null;
  const index = state.stages.findIndex((item) => item.id === stage);
  const design = state.stages.findIndex((item) => item.id === DESIGN_STAGE);
  if (design === -1 || index <= design) return null;
  if (isFile(join(root, documentPaths(state.id).design))) return null;
  const declared = readSpecReferences(root, state.id)?.declared ?? null;
  const conditions = designConditions(declared);
  if (conditions.length === 0) return null;
  return {
    conditions,
    reason: `고친 "${CHANGES_SECTION}"이 설계의 조건에 걸리는데 설계 문서가 없다. ${conditions.map((item) => item.reason).join(" ")}`,
  };
}

// 승인 요청에 보이는 컨벤션 문서의 상태다. 이 작업에서 새로 만들었는지, 바꿨는지, 그대로인지다.
export function conventionsStatus(
  root: string,
  state: WorkState,
): "none" | "new" | "changed" | "same" {
  const now = hashFile(root, CONVENTIONS_FILE);
  const before = projectBefore(root, state)?.conventions ?? null;
  if (now === null) return "none";
  if (before === null) return "new";
  return now === before ? "same" : "changed";
}

// 설계 문서의 "컨벤션과 다른 점"의 항목이다. 승인 요청에 보여 준다.
export function readDeviations(root: string, work: string): string[] {
  const path = documentPaths(work).design;
  if (!isFile(join(root, path))) return [];
  const { sections } = split(readLines(join(root, path)), 2);
  const section = sections.find((item) => item.title === DEVIATION_SECTION);
  if (section === undefined) return [];
  return checkDeviations(section, null, () => {});
}
