import { isRecord, isStringArray } from "./errors.ts";
import type { Decision, Requirement, SpecSummary } from "./spec.ts";

// 승인할 때의 문서 내용이다. 다시 승인을 요청할 때 바뀐 것을 계산하는 데 쓴다.
export type SpecSnapshot = {
  purpose: string;
  requirements: Requirement[];
  decisions: Decision[];
  criteria: {
    id: string;
    method: string;
    given: string[];
    when: string[];
    then: string[];
  }[];
  outOfScope: string[];
  assumptions: { id: string; text: string }[];
  openItems: { id: string; text: string; excluded: string }[];
};

const KINDS = [
  "requirements",
  "decisions",
  "criteria",
  "assumptions",
  "openItems",
] as const;

type Kind = (typeof KINDS)[number];

type Entry = SpecSnapshot[Kind][number];

export type SpecChanges = {
  purpose: { before: string; after: string } | null;
  added: { kind: Kind; id: string; after: Entry }[];
  changed: { kind: Kind; id: string; before: Entry; after: Entry }[];
  removed: { kind: Kind; id: string; before: Entry }[];
  outOfScope: { added: string[]; removed: string[] };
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
    criteria: summary.criteria.map(({ id, method, given, when, then }) => ({
      id,
      method,
      given,
      when,
      then,
    })),
    outOfScope: summary.outOfScope,
    assumptions: summary.assumptions.map(({ id, text }) => ({ id, text })),
    openItems: summary.openItems.map(({ id, text, excluded }) => ({
      id,
      text,
      excluded,
    })),
  };
}

function hasStrings(value: unknown, keys: string[]): boolean {
  return isRecord(value) && keys.every((key) => typeof value[key] === "string");
}

function listOf(value: unknown, guard: (item: unknown) => boolean): boolean {
  return Array.isArray(value) && value.every(guard);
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
        isStringArray(item.then),
    ) &&
    isStringArray(value.outOfScope) &&
    listOf(value.assumptions, (item) => hasStrings(item, ["id", "text"])) &&
    listOf(value.openItems, (item) =>
      hasStrings(item, ["id", "text", "excluded"]),
    )
  );
}

// ID가 같으면 같은 항목으로 본다. 항목의 칸이 하나라도 다르면 바뀐 것이다.
export function compareSnapshots(
  before: SpecSnapshot,
  after: SpecSnapshot,
): SpecChanges {
  const changes: SpecChanges = {
    purpose:
      before.purpose === after.purpose
        ? null
        : { before: before.purpose, after: after.purpose },
    added: [],
    changed: [],
    removed: [],
    outOfScope: {
      added: after.outOfScope.filter(
        (line) => !before.outOfScope.includes(line),
      ),
      removed: before.outOfScope.filter(
        (line) => !after.outOfScope.includes(line),
      ),
    },
  };
  for (const kind of KINDS) {
    const old: Entry[] = before[kind];
    const now: Entry[] = after[kind];
    const previous = new Map(old.map((entry) => [entry.id, entry]));
    const current = new Set(now.map((entry) => entry.id));
    for (const entry of now) {
      const earlier = previous.get(entry.id);
      if (earlier === undefined) {
        changes.added.push({ kind, id: entry.id, after: entry });
      } else if (JSON.stringify(earlier) !== JSON.stringify(entry)) {
        changes.changed.push({
          kind,
          id: entry.id,
          before: earlier,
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
  return changes;
}
