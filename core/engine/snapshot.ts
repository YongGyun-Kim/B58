import { isRecord, isStringArray } from "./errors.ts";
import type {
  Block,
  Decision,
  Requirement,
  SpecSummary,
  Story,
} from "./spec.ts";

type CriterionEntry = {
  id: string;
  method: string;
  given: string[];
  when: string[];
  then: string[];
  requirements?: string[];
};

type DeclaredLines = { entrances: string; data: string; dependencies: string };

// 승인하거나 승인을 요청할 때의 문서 내용이다. 다시 승인을 요청할 때 바뀐 것을 계산하는 데 쓴다.
// 0.9.x가 저장한 요약에는 terms, stories, blocks와 기준의 requirements가 없다.
// 설계 단계가 없던 엔진이 저장한 요약에는 declared가 없다.
export type SpecSnapshot = {
  purpose: string;
  requirements: Requirement[];
  decisions: Decision[];
  criteria: CriterionEntry[];
  outOfScope: string[];
  assumptions: { id: string; text: string }[];
  openItems: { id: string; text: string; excluded: string }[];
  terms?: string[];
  stories?: Story[];
  blocks?: Block[];
  declared?: DeclaredLines | null;
};

const KINDS = [
  "requirements",
  "blocks",
  "stories",
  "criteria",
  "decisions",
  "assumptions",
  "openItems",
] as const;

type Kind = (typeof KINDS)[number];

type Entry = NonNullable<SpecSnapshot[Kind]>[number];

type Lines = { added: string[]; removed: string[] };

export type SpecChanges = {
  purpose: { before: string; after: string } | null;
  added: { kind: Kind; id: string; after: Entry }[];
  changed: { kind: Kind; id: string; before: Entry; after: Entry }[];
  removed: { kind: Kind; id: string; before: Entry }[];
  outOfScope: Lines;
  terms: Lines;
  // "바뀌는 곳"의 세 줄이 바뀌었으면 이전 값과 지금 값이다. 그대로면 null이다.
  declared: {
    before: DeclaredLines | null;
    after: DeclaredLines | null;
  } | null;
  // true면 문서에 이 목록으로 드러나지 않은 변경이 있을 수 있다.
  // 목록이 모두 비었는데 문서가 다르거나, 기준 문서의 요약이 이전 형식이라 비교하지 못한 칸이 있을 때다.
  unlisted: boolean;
};

export function snapshotSpec(summary: SpecSummary): SpecSnapshot {
  return {
    purpose: summary.purpose,
    requirements: summary.requirements.map(({ id, text, sources }) => ({
      id,
      text,
      sources,
    })),
    decisions: summary.decisions.map(
      ({ id, text, reason, basis, rejected }) => ({
        id,
        text,
        reason,
        basis,
        rejected,
      }),
    ),
    criteria: summary.criteria.map(
      ({ id, method, given, when, then, requirements }) => ({
        id,
        method,
        given,
        when,
        then,
        requirements,
      }),
    ),
    outOfScope: summary.outOfScope,
    assumptions: summary.assumptions.map(({ id, text }) => ({ id, text })),
    openItems: summary.openItems.map(({ id, text, excluded }) => ({
      id,
      text,
      excluded,
    })),
    terms: summary.terms,
    stories: summary.stories.map(({ id, text, requirements, priority }) => ({
      id,
      text,
      requirements,
      priority,
    })),
    blocks: summary.blocks.map(({ id, fields }) => ({ id, fields })),
    declared: summary.declared === null ? null : { ...summary.declared.lines },
  };
}

function hasStrings(value: unknown, keys: string[]): boolean {
  return isRecord(value) && keys.every((key) => typeof value[key] === "string");
}

function listOf(value: unknown, guard: (item: unknown) => boolean): boolean {
  return Array.isArray(value) && value.every(guard);
}

function optional(value: unknown, guard: (value: unknown) => boolean) {
  return value === undefined || guard(value);
}

export function isSpecSnapshot(value: unknown): value is SpecSnapshot {
  return (
    isRecord(value) &&
    typeof value.purpose === "string" &&
    listOf(
      value.requirements,
      (item) =>
        hasStrings(item, ["id", "text"]) &&
        isRecord(item) &&
        isStringArray(item.sources),
    ) &&
    listOf(value.decisions, (item) =>
      hasStrings(item, ["id", "text", "reason", "basis", "rejected"]),
    ) &&
    listOf(
      value.criteria,
      (item) =>
        hasStrings(item, ["id", "method"]) &&
        isRecord(item) &&
        isStringArray(item.given) &&
        isStringArray(item.when) &&
        isStringArray(item.then) &&
        optional(item.requirements, isStringArray),
    ) &&
    isStringArray(value.outOfScope) &&
    listOf(value.assumptions, (item) => hasStrings(item, ["id", "text"])) &&
    listOf(value.openItems, (item) =>
      hasStrings(item, ["id", "text", "excluded"]),
    ) &&
    optional(value.terms, isStringArray) &&
    optional(value.stories, (stories) =>
      listOf(
        stories,
        (item) =>
          hasStrings(item, ["id", "text", "priority"]) &&
          isRecord(item) &&
          isStringArray(item.requirements),
      ),
    ) &&
    optional(value.blocks, (blocks) =>
      listOf(
        blocks,
        (item) =>
          hasStrings(item, ["id"]) &&
          isRecord(item) &&
          isRecord(item.fields) &&
          Object.values(item.fields).every(
            (field) => typeof field === "string",
          ),
      ),
    ) &&
    optional(
      value.declared,
      (declared) =>
        declared === null ||
        hasStrings(declared, ["entrances", "data", "dependencies"]),
    )
  );
}

// 객체의 열쇠를 정렬해서 비교한다. 블록의 칸 순서만 바뀐 것은 바뀐 것으로 보지 않는다.
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    isRecord(inner)
      ? Object.fromEntries(
          Object.entries(inner).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : inner,
  );
}

function compareLines(before: string[], after: string[]): Lines {
  return {
    added: after.filter((line) => !before.includes(line)),
    removed: before.filter((line) => !after.includes(line)),
  };
}

function withoutRequirements(entry: Entry): Entry {
  const { requirements: _, ...rest } = entry as CriterionEntry;
  return rest;
}

// ID가 같으면 같은 항목으로 본다. 항목의 칸이 하나라도 다르면 바뀐 것이다.
// 기준 문서의 요약에 없는 종류는 비교하지 않는다. 모두 "더한 것"으로 나오지 않게 하고 unlisted를 참으로 한다.
export function compareSnapshots(
  before: SpecSnapshot,
  after: SpecSnapshot,
): SpecChanges {
  let partial = false;
  const changes: SpecChanges = {
    purpose:
      before.purpose === after.purpose
        ? null
        : { before: before.purpose, after: after.purpose },
    added: [],
    changed: [],
    removed: [],
    outOfScope: compareLines(before.outOfScope, after.outOfScope),
    terms: { added: [], removed: [] },
    declared: null,
    unlisted: false,
  };
  // 설계 단계가 없던 엔진의 요약에는 이 칸이 없다. 그런 작업에는 "바뀌는 곳"이 없어서 비교하지 않는다.
  if (
    before.declared !== undefined &&
    canonical(before.declared) !== canonical(after.declared ?? null)
  ) {
    changes.declared = {
      before: before.declared,
      after: after.declared ?? null,
    };
  }
  if (before.terms === undefined) {
    partial = true;
  } else {
    changes.terms = compareLines(before.terms, after.terms ?? []);
  }
  for (const kind of KINDS) {
    const earlier: Entry[] | undefined = before[kind];
    if (earlier === undefined) {
      partial = true;
      continue;
    }
    let old: Entry[] = earlier;
    let now: Entry[] = after[kind] ?? [];
    // 0.9.x의 기준에는 가리키는 요구사항이 없다. 그 칸을 빼고 비교한다.
    if (
      kind === "criteria" &&
      old.some((entry) => !("requirements" in entry))
    ) {
      partial = true;
      old = old.map(withoutRequirements);
      now = now.map(withoutRequirements);
    }
    const previous = new Map(old.map((entry) => [entry.id, entry]));
    const current = new Set(now.map((entry) => entry.id));
    for (const entry of now) {
      const found = previous.get(entry.id);
      if (found === undefined) {
        changes.added.push({ kind, id: entry.id, after: entry });
      } else if (canonical(found) !== canonical(entry)) {
        changes.changed.push({
          kind,
          id: entry.id,
          before: found,
          after: entry,
        });
      }
    }
    for (const entry of old) {
      if (!current.has(entry.id)) {
        changes.removed.push({ kind, id: entry.id, before: entry });
      }
    }
  }
  const listed =
    changes.purpose !== null ||
    changes.declared !== null ||
    changes.added.length > 0 ||
    changes.changed.length > 0 ||
    changes.removed.length > 0 ||
    [changes.outOfScope, changes.terms].some(
      (lines) => lines.added.length > 0 || lines.removed.length > 0,
    );
  changes.unlisted = partial || !listed;
  return changes;
}
