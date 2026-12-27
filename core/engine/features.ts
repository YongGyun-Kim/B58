import { readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, posix } from "node:path";
import { isTestFile } from "./checks.ts";
import { fileAt, workBase } from "./git.ts";
import { importGraph } from "./imports.ts";
import { readWork, WORK_ID, type WorkState } from "./record.ts";
import { readCriteria, type Criterion } from "./spec.ts";

export const FEATURES_DIR = "docs/features";
export const OUTSIDE_FILE = `${FEATURES_DIR}/_outside.md`;

const ENTRY_SECTION = "관련 코드";
const CRITERIA_SECTION = "실행으로 확인한 기준";
const WORKS_SECTION = "바꾼 작업";
const SECTIONS = [
  "가는 길",
  "CLI로 조작",
  "알려진 함정",
  ENTRY_SECTION,
  CRITERIA_SECTION,
  WORKS_SECTION,
];
const PRODUCT_FILE = /\.(?:ts|tsx|js|jsx|mjs|cjs|css|scss)$/;
const DECLARATION_FILE = /\.d\.ts$/;
const CONFIG_FILE = /\.config\./;
const EXCLUDED_DIRS = ["docs/", "tools/agent-app/"];
const SECTION_HEADING = /^##(?!#)\s+(.+?)\s*$/;
const FENCE = /^\s*(```|~~~)/;
const BACKTICK_PATH = /`([^`]+)`/g;
const CRITERION_ENTRY = /^-\s+(\S+)\s+([A-Z]+\d+(?:\.\d+)*)\s*[:：]\s*\S/;
const WORK_ENTRY = /^-\s+(\S+)/;
const OUTSIDE_ENTRY = /^-\s+`([^`]+)`\s*[:：]\s*\S/;
const LIST_ITEM = /^-\s/;
const EMPTY_MARK = /^(?:-\s+)?없음\.?$/;
// 검증 에이전트의 턴 상한이 30이라서 다시 실행할 앞 작업의 기준을 줄인다. 재지 않은 임시 값이다.
const EARLIER_CRITERIA_LIMIT = 8;
const UNKNOWN_CHANGES =
  "이 작업에서 바뀐 파일을 알 수 없다. git 저장소가 아니거나 작업을 시작한 커밋을 모른다.";

type FeatureMap = {
  path: string;
  // 구역의 이름마다 비어 있지 않은 줄이다. 코드 블록을 여닫는 줄은 뺀다.
  sections: Map<string, string[]>;
  duplicated: string[];
  entries: string[];
  criteria: { work: string; id: string }[];
  malformed: string[];
  works: string[];
};

export type FeatureMapRun = {
  id: string;
  builtin: "feature-map";
  passed: boolean;
  exitCode: null;
  timedOut: false;
  error: null;
  maps: string[];
  problems: string[];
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

function readText(root: string, path: string): string | null {
  try {
    return readFileSync(join(root, path), "utf8");
  } catch {
    return null;
  }
}

function lines(text: string | null): string[] {
  return (text ?? "").replace(/^﻿/, "").split(/\r?\n/);
}

function normalize(path: string): string {
  return posix.normalize(path.trim());
}

function isInside(path: string): boolean {
  return path !== ".." && !path.startsWith("../") && !isAbsolute(path);
}

// 제품 코드 파일이다. 테스트 파일, 형 선언, 설정 파일, 점으로 시작하는 폴더와 파일, node_modules, docs/, tools/agent-app/의 파일은 뺀다.
export function isProductCode(path: string): boolean {
  const parts = path.split("/");
  const name = parts.at(-1) ?? "";
  return (
    PRODUCT_FILE.test(name) &&
    !DECLARATION_FILE.test(name) &&
    !CONFIG_FILE.test(name) &&
    !isTestFile(path) &&
    !parts.some((part) => part.startsWith(".") || part === "node_modules") &&
    !EXCLUDED_DIRS.some((dir) => path.startsWith(dir))
  );
}

// 지운 파일은 어느 입구에서도 닿지 않는다. 지금 있는 파일만 센다.
function productFiles(root: string, changed: string[]): string[] {
  return changed.filter(
    (path) => isProductCode(path) && isFile(join(root, path)),
  );
}

function isMapPath(path: string): boolean {
  const name = path.slice(FEATURES_DIR.length + 1);
  return (
    path.startsWith(`${FEATURES_DIR}/`) &&
    !name.includes("/") &&
    name.endsWith(".md") &&
    !name.startsWith("_")
  );
}

function listMaps(root: string): string[] {
  let names: string[];
  try {
    names = readdirSync(join(root, FEATURES_DIR));
  } catch {
    return [];
  }
  return names
    .map((name) => `${FEATURES_DIR}/${name}`)
    .filter((path) => isMapPath(path) && isFile(join(root, path)))
    .sort();
}

function readMap(root: string, path: string): FeatureMap {
  const sections = new Map<string, string[]>();
  const duplicated: string[] = [];
  let current: string[] | null = null;
  let fenced = false;
  for (const raw of lines(readText(root, path))) {
    if (FENCE.test(raw)) {
      fenced = !fenced;
      continue;
    }
    const heading = fenced ? null : SECTION_HEADING.exec(raw);
    if (heading !== null) {
      const title = heading[1] ?? "";
      current = sections.has(title) ? null : [];
      if (current === null) duplicated.push(title);
      else sections.set(title, current);
      continue;
    }
    const line = raw.trim();
    if (current !== null && line !== "") current.push(line);
  }
  const plain = (title: string) =>
    (sections.get(title) ?? []).map((line) => line.replaceAll("`", ""));
  const criteria: FeatureMap["criteria"] = [];
  const malformed: string[] = [];
  for (const line of plain(CRITERIA_SECTION)) {
    if (EMPTY_MARK.test(line)) continue;
    const match = CRITERION_ENTRY.exec(line);
    if (match === null) malformed.push(line);
    else criteria.push({ work: match[1] ?? "", id: match[2] ?? "" });
  }
  return {
    path,
    sections,
    duplicated,
    entries: (sections.get(ENTRY_SECTION) ?? []).flatMap((line) =>
      [...line.matchAll(BACKTICK_PATH)].map((match) =>
        normalize(match[1] ?? ""),
      ),
    ),
    criteria,
    malformed,
    works: plain(WORKS_SECTION).flatMap((line) => {
      const work = WORK_ENTRY.exec(line)?.[1] ?? "";
      return WORK_ID.test(work) ? [work] : [];
    }),
  };
}

// _outside.md의 "- `경로`: 이유" 줄이다. 이유가 없는 목록 줄은 malformed에 넣는다.
function readOutside(text: string | null): {
  files: Set<string>;
  malformed: string[];
} {
  const files = new Set<string>();
  const malformed: string[] = [];
  for (const raw of lines(text)) {
    const line = raw.trim();
    if (!LIST_ITEM.test(line) || EMPTY_MARK.test(line)) continue;
    const match = OUTSIDE_ENTRY.exec(line);
    if (match === null) malformed.push(line);
    else files.add(normalize(match[1] ?? ""));
  }
  return { files, malformed };
}

function readMaps(root: string, paths = listMaps(root)): FeatureMap[] {
  return paths.map((path) => readMap(root, path));
}

// 지도마다 "관련 코드"의 입구에서 import를 따라가 닿는 파일이다.
function reachOf(root: string, maps: FeatureMap[]): Map<string, Set<string>> {
  const reach = importGraph(root);
  return new Map(maps.map((map) => [map.path, reach(map.entries)]));
}

function touching(
  maps: FeatureMap[],
  reached: Map<string, Set<string>>,
  path: string,
): FeatureMap[] {
  return maps.filter((map) => reached.get(map.path)?.has(path) === true);
}

function memo<T>(compute: (key: string) => T): (key: string) => T {
  const known = new Map<string, T>();
  return (key) => {
    if (!known.has(key)) known.set(key, compute(key));
    return known.get(key) as T;
  };
}

// 규칙 1~3이다. 구역, 관련 코드의 경로, 실행으로 확인한 기준이 가리키는 작업과 기준을 본다.
function mapProblems(
  root: string,
  map: FeatureMap,
  criteriaOf: (work: string) => Criterion[] | null,
): string[] {
  const problems: string[] = [];
  for (const title of SECTIONS) {
    const body = map.sections.get(title);
    if (body === undefined) {
      problems.push(
        `${map.path}에 "## ${title}" 구역이 없다. 구역을 더하고 내용을 쓴다. 지도가 아닌 파일이면 이름을 _로 시작하게 바꾼다.`,
      );
    } else if (body.length === 0) {
      problems.push(
        `${map.path}의 "${title}" 구역이 비어 있다. ${title === CRITERIA_SECTION ? '실행으로 확인한 기준이 없으면 "없음"을 쓴다.' : "내용을 쓴다."}`,
      );
    }
  }
  for (const title of map.duplicated) {
    problems.push(
      `${map.path}에 "## ${title}" 구역이 두 번 나온다. 한 구역으로 합친다.`,
    );
  }
  const entryLines = map.sections.get(ENTRY_SECTION) ?? [];
  if (entryLines.length > 0 && map.entries.length === 0) {
    problems.push(
      `${map.path}의 "${ENTRY_SECTION}"에 백틱으로 감싼 파일 경로가 없다. 입구 파일을 "- \`src/app/page.tsx\`" 형식으로 쓴다.`,
    );
  }
  for (const entry of map.entries) {
    if (!isInside(entry) || !isFile(join(root, entry))) {
      problems.push(
        `${map.path}의 "${ENTRY_SECTION}"에 적은 파일이 없다: ${entry}. 프로젝트 안의 입구 파일 경로로 고친다. 입구가 없어졌으면 지도를 지운다.`,
      );
    }
  }
  for (const line of map.malformed) {
    problems.push(
      `${map.path}의 "${CRITERIA_SECTION}"에 형식이 맞지 않는 줄이 있다: "${line}". "- <작업 ID> <기준 ID>: <한 줄 요약>" 형식으로 쓴다.`,
    );
  }
  for (const { work, id } of map.criteria) {
    const criteria = WORK_ID.test(work) ? criteriaOf(work) : null;
    if (criteria === null) {
      problems.push(
        `${map.path}의 "${CRITERIA_SECTION}"이 가리키는 작업이 없다: ${work}. docs/work/${work}/requirements.md가 없다. 작업 ID를 고친다.`,
      );
    } else if (!criteria.some((criterion) => criterion.id === id)) {
      problems.push(
        `${map.path}의 "${CRITERIA_SECTION}"이 가리키는 기준이 없다: ${work} ${id}. docs/work/${work}/의 문서에서 이 ID를 찾지 못했다. 기준 ID를 고친다.`,
      );
    }
  }
  return problems;
}

// changed는 이 작업에서 바뀐 파일이고 verified는 이 작업에서 실행 확인으로 통과한 기준의 ID다.
// changed가 null이면 바뀐 파일을 알 수 없으므로 규칙 1~3만 본다.
export function checkFeatureMap(
  root: string,
  id: string,
  work: string,
  changed: string[] | null,
  verified: string[],
): FeatureMapRun {
  const maps = readMaps(root);
  const criteriaOf = memo((other) => readCriteria(root, other));
  const problems = maps.flatMap((map) => mapProblems(root, map, criteriaOf));
  if (changed !== null) {
    const outside = readOutside(readText(root, OUTSIDE_FILE));
    const reached = reachOf(root, maps);
    for (const line of outside.malformed) {
      problems.push(
        `${OUTSIDE_FILE}의 줄에 이유가 없다: "${line}". "- \`경로\`: 이유" 형식으로 쓴다.`,
      );
    }
    for (const path of productFiles(root, changed)) {
      const found = touching(maps, reached, path);
      if (found.length === 0 && !outside.files.has(path)) {
        problems.push(
          `이 작업에서 바뀐 파일에 닿는 지도가 없다: ${path}. 이 파일이 새 입구면 지도를 만들고 "${ENTRY_SECTION}"에 적는다. 입구가 아니면 이 파일을 import하는 입구에 지도가 있는지 본다. 어느 입구에서도 닿지 않는 파일이면 ${OUTSIDE_FILE}에 "- \`${path}\`: <이유>" 줄을 쓴다.`,
        );
      } else if (
        found.length > 0 &&
        !found.some((map) => map.works.includes(work))
      ) {
        const names = found.map((map) => map.path).join(", ");
        problems.push(
          `이 작업에서 바뀐 ${path}에 닿는 지도(${names}) 가운데 "${WORKS_SECTION}"에 이 작업이 있는 지도가 없다. 이 변경을 보여 주는 지도 하나 이상의 "${WORKS_SECTION}"에 "- ${work}" 줄을 더한다.`,
        );
      }
    }
    for (const path of outside.files) {
      const found = touching(maps, reached, path);
      if (found.length > 0) {
        const names = found.map((map) => map.path).join(", ");
        problems.push(
          `${OUTSIDE_FILE}에 적은 파일이 지도(${names})에서 닿는다: ${path}. ${OUTSIDE_FILE}에서 이 줄을 지운다.`,
        );
      }
    }
    for (const criterion of verified) {
      const recorded = maps.some((map) =>
        map.criteria.some(
          (item) => item.work === work && item.id === criterion,
        ),
      );
      if (!recorded) {
        problems.push(
          `이 작업에서 실행 확인으로 통과한 기준의 줄이 어느 지도의 "${CRITERIA_SECTION}"에도 없다: ${criterion}. 이 기준이 확인한 동작을 보여 주는 지도에 "- ${work} ${criterion}: <한 줄 요약>" 줄을 더한다.`,
        );
      }
    }
  }
  const passed = problems.length === 0;
  const note =
    changed === null
      ? ` ${UNKNOWN_CHANGES} 지도의 형식, 관련 코드, 실행으로 확인한 기준만 검사했다.`
      : "";
  return {
    id,
    builtin: "feature-map",
    passed,
    exitCode: null,
    timedOut: false,
    error: null,
    maps: maps.map((map) => map.path),
    problems,
    reason: passed
      ? `기능 지도 ${maps.length}개를 검사했고 문제를 찾지 못했다.${note}`
      : `기능 지도 검사가 문제 ${problems.length}개를 찾았다.${note}`,
    next: passed
      ? ""
      : `problems의 문제마다 적힌 파일을 고친다. ${FEATURES_DIR}의 지도와 ${OUTSIDE_FILE}만 고치고 제품 코드는 바꾸지 않는다.`,
  };
}

// b58 next가 기능 지도 단계에서 주는 계산 결과다. 에이전트가 고칠 지도를 이것만 보고 정한다.
export function describeFeatures(
  root: string,
  changed: string[] | null,
  verified: string[],
) {
  if (changed === null) {
    return {
      files: null,
      unmapped: null,
      verifiedCriteria: verified,
      reason: `${UNKNOWN_CHANGES} feature-map 검사는 지도의 형식, 관련 코드, 실행으로 확인한 기준만 본다.`,
    };
  }
  const maps = readMaps(root);
  const reached = reachOf(root, maps);
  const files: { path: string; maps: string[] }[] = [];
  const unmapped: string[] = [];
  for (const path of productFiles(root, changed)) {
    const found = touching(maps, reached, path).map((map) => map.path);
    if (found.length === 0) unmapped.push(path);
    else files.push({ path, maps: found });
  }
  return { files, unmapped, verifiedCriteria: verified, reason: null };
}

// b58 brief가 검증 에이전트에게 주는 지도다. 이 작업을 시작하기 전부터 있던 지도 가운데 바뀐 제품 코드 파일에 닿는 것만 준다.
// 앞 작업의 기준은 모든 지도에서 합쳐 최근 작업부터 EARLIER_CRITERIA_LIMIT개까지 주고 넘친 수를 omitted로 준다.
// 같은 기준이 지도 여럿에 있으면 앞의 지도에만 넣는다.
export function describeEarlierMaps(
  root: string,
  state: WorkState,
  changed: string[] | null,
) {
  const base = workBase(root, state).point;
  if (changed === null || base === null) return null;
  const dirty = new Set(state.dirty ?? []);
  const maps = readMaps(
    root,
    listMaps(root).filter(
      (path) => dirty.has(path) || fileAt(root, base, path) !== null,
    ),
  );
  const reached = reachOf(root, maps);
  const files = productFiles(root, changed);
  const touched = maps
    .map((map) => ({
      map,
      files: files.filter((path) => reached.get(map.path)?.has(path)),
    }))
    .filter((item) => item.files.length > 0);
  const criteriaOf = memo((work) => readCriteria(root, work));
  const startedAt = memo((work) => {
    try {
      return readWork(root, work).state.startedAt;
    } catch {
      return "";
    }
  });
  const seen = new Set<string>();
  const earlier: { map: string; work: string; criterion: Criterion }[] = [];
  for (const { map } of touched) {
    for (const { work, id } of map.criteria) {
      const key = `${work} ${id}`;
      if (work === state.id || !WORK_ID.test(work) || seen.has(key)) continue;
      seen.add(key);
      const criterion = criteriaOf(work)?.find((item) => item.id === id);
      if (criterion !== undefined)
        earlier.push({ map: map.path, work, criterion });
    }
  }
  // 기록이 없는 작업은 시작 시각이 빈 문자열이라 가장 오래된 것으로 친다.
  const kept = earlier
    .map((item, index) => ({ item, index }))
    .sort(
      (a, b) =>
        startedAt(b.item.work).localeCompare(startedAt(a.item.work)) ||
        a.index - b.index,
    )
    .slice(0, EARLIER_CRITERIA_LIMIT)
    .map(({ item }) => item);
  return {
    maps: touched.map(({ map, files: reaching }) => ({
      path: map.path,
      changedFiles: reaching,
      criteria: kept
        .filter((item) => item.map === map.path)
        .map(({ work, criterion: { id, given, when, then } }) => ({
          work,
          id,
          given,
          when,
          then,
        })),
    })),
    omitted: earlier.length - kept.length,
  };
}

function mapName(path: string): string {
  return path.slice(FEATURES_DIR.length + 1, -".md".length);
}

// 지도마다 이름과 "관련 코드"의 입구 파일이다. 이름은 지도의 파일 이름에서 .md를 뺀 것이다.
export function listEntrances(
  root: string,
): { name: string; path: string; entries: string[]; works: string[] }[] {
  return readMaps(root).map((map) => ({
    name: mapName(map.path),
    path: map.path,
    entries: map.entries,
    works: map.works,
  }));
}

// 이 작업에서 바뀐 제품 코드 파일마다 그 파일에 닿는 지도의 이름이다. 닿는 지도가 없는 파일은 넣지 않는다.
export function mapsReaching(
  root: string,
  changed: string[],
): Map<string, string[]> {
  const maps = readMaps(root);
  const reached = reachOf(root, maps);
  const found = new Map<string, string[]>();
  for (const path of productFiles(root, changed)) {
    const names = touching(maps, reached, path).map((map) => mapName(map.path));
    if (names.length > 0) found.set(path, names);
  }
  return found;
}

// 마지막 요약에 넣는, 이 작업에서 만들거나 고친 지도와 _outside.md에 새로 적은 파일이다.
export function describeMapChanges(
  root: string,
  base: string | null,
  changed: string[] | null,
): { featureMaps: string[] | null; outsideAdded: string[] | null } {
  if (changed === null || base === null) {
    return { featureMaps: null, outsideAdded: null };
  }
  const before = readOutside(fileAt(root, base, OUTSIDE_FILE)).files;
  const now = readOutside(readText(root, OUTSIDE_FILE)).files;
  return {
    featureMaps: changed.filter(
      (path) => isMapPath(path) && isFile(join(root, path)),
    ),
    outsideAdded: changed.includes(OUTSIDE_FILE)
      ? [...now].filter((path) => !before.has(path))
      : [],
  };
}
