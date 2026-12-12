import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkSpec,
  hashDocuments,
  sameDocuments,
} from "../core/engine/spec.ts";
import { REQUIREMENTS, STORIES, writeSpec } from "./helpers.ts";

const WORK = "add-login";
const EXAMPLES = join(import.meta.dir, "..", "docs", "requirements");
const FR1 =
  "- FR1. 사용자가 맞는 비밀번호로 로그인을 요청하면, 시스템은 세션을 만든다.";
const THEN = "- Then 시스템은 세션을 만든다";

let project = "";

function check(requirements = REQUIREMENTS, stories = STORIES) {
  writeSpec(project, WORK, requirements, stories);
  return checkSpec(project, WORK).problems;
}

function rules(problems: { rule: string }[]): string[] {
  return [...new Set(problems.map((problem) => problem.rule))].sort();
}

function withRequirement(sentence: string): string {
  return REQUIREMENTS.replace(FR1, `- FR1. ${sentence}`);
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "b58-spec-"));
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

test("형식 문서의 예시는 문제 없이 통과한다", () => {
  const problems = check(
    readFileSync(join(EXAMPLES, "example-spec.md"), "utf8"),
    readFileSync(join(EXAMPLES, "example-spec.stories.md"), "utf8"),
  );

  expect(problems).toEqual([]);
});

test("문서가 없으면 문서마다 문제를 알린다", () => {
  const { problems, documents } = checkSpec(project, WORK);

  expect(problems.map((problem) => problem.file)).toEqual([
    "docs/work/add-login/requirements.md",
    "docs/work/add-login/stories.md",
  ]);
  expect(rules(problems)).toEqual(["파일"]);
  expect(documents).toEqual([]);
});

test("고정 섹션이 빠지거나 비거나 순서가 다르면 문제다", () => {
  const missing = check(REQUIREMENTS.replace("## 가정\n\n없음\n\n", ""));
  const empty = check(REQUIREMENTS.replace("## 가정\n\n없음", "## 가정\n"));
  const swapped = check(
    REQUIREMENTS.replace(
      "## 가정\n\n없음\n\n## 미정\n\n없음\n",
      "## 미정\n\n없음\n\n## 가정\n\n없음\n",
    ),
  );
  const extra = check(`${REQUIREMENTS}\n## 화면\n\n- 로그인 화면\n`);
  const nothingOut = check(REQUIREMENTS.replace("- 소셜 로그인", "없음"));

  expect(missing[0]?.message).toContain('"## 가정" 섹션이 없다');
  expect(empty[0]?.message).toContain("비어 있다");
  expect(swapped[0]?.message).toContain("순서가 다르다");
  expect(extra[0]?.message).toContain("정해진 섹션이 아니다");
  expect(nothingOut[0]?.message).toContain("하나 이상");
  for (const problems of [missing, empty, swapped, extra, nothingOut]) {
    expect(rules(problems)).toEqual(["섹션"]);
  }
});

test("코드 블록 안의 제목은 섹션으로 세지 않는다", () => {
  const problems = check(
    REQUIREMENTS.replace(
      "가입한 사용자는",
      "```markdown\n## 가짜 섹션\n```\n\n가입한 사용자는",
    ),
  );

  expect(problems).toEqual([]);
});

test("기능 요구사항의 주체가 시스템이 아니면 문제다", () => {
  const problems = check(withRequirement("사용자는 로그인을 요청한다."));

  expect(rules(problems)).toEqual(["S5"]);
  expect(problems[0]?.line).toBe(15);
});

test("비기능 요구사항에 수치와 범위 표현이 없으면 문제다", () => {
  const withNfr = (sentence: string) =>
    REQUIREMENTS.replace(
      "### 비기능 요구사항\n\n없음",
      `### 비기능 요구사항\n\n- NFR1. ${sentence}`,
    );
  const stories = STORIES.replace("- 요구사항: FR1", "- 요구사항: FR1, NFR1");

  const vague = check(
    withNfr("시스템은 로그인 요청을 받은 시점부터 세션을 만든다."),
    stories,
  );
  const measured = check(
    withNfr("시스템은 로그인 요청을 받은 시점부터 2초 이하에 세션을 만든다."),
    stories,
  );

  expect(rules(vague)).toEqual(["NFR"]);
  expect(measured).toEqual([]);
});

test("같은 ID를 두 번 쓰면 문제다", () => {
  const problems = check(
    REQUIREMENTS.replace(
      FR1,
      `${FR1}\n- FR1. 사용자가 로그아웃을 요청하면, 시스템은 세션을 지운다.`,
    ),
  );

  expect(rules(problems)).toEqual(["ID"]);
});

test("요구사항마다 스토리가 있어야 하고 스토리는 있는 요구사항만 가리킨다", () => {
  const uncovered = check(
    REQUIREMENTS.replace(
      FR1,
      `${FR1}\n- FR2. 사용자가 로그아웃을 요청하면, 시스템은 세션을 지운다.`,
    ),
  );
  const unknown = check(
    REQUIREMENTS,
    STORIES.replace("- 요구사항: FR1", "- 요구사항: FR1, FR9, C-NFR1"),
  );

  expect(uncovered.map((problem) => problem.message)).toEqual([
    expect.stringContaining("다루는 스토리가 없는 요구사항이다: FR2"),
  ]);
  expect(unknown.map((problem) => problem.message)).toEqual([
    expect.stringContaining("요구사항 문서에 없는 ID를 가리킨다: FR9 (US1.1)"),
  ]);
});

test("스토리의 인수 기준은 2개 이상 6개 이하이고 줄이 모두 있어야 한다", () => {
  const second = STORIES.slice(STORIES.indexOf("### AC1.1.2"));
  const one = check(REQUIREMENTS, STORIES.replace(second, ""));
  const seven = check(
    REQUIREMENTS,
    STORIES +
      [3, 4, 5, 6, 7]
        .map((n) => second.replace("AC1.1.2", `AC1.1.${n}`))
        .map((block) => `\n${block}`)
        .join(""),
  );
  const noThen = check(REQUIREMENTS, STORIES.replace(`${THEN}\n`, ""));
  const badMethod = check(
    REQUIREMENTS,
    STORIES.replace("- 판정 방법: 자동 테스트", "- 판정 방법: 눈으로 확인"),
  );
  const otherStory = check(
    REQUIREMENTS,
    STORIES.replace("### AC1.1.2", "### AC2.1.2"),
  );

  expect(one[0]?.message).toContain("인수 기준이 1개다");
  expect(seven[0]?.message).toContain("인수 기준이 7개다");
  expect(noThen[0]?.message).toContain("Then 줄이 없다");
  expect(badMethod[0]?.message).toContain("판정 방법");
  expect(otherStory[0]?.message).toContain("AC2.1.2 (스토리 US1.1)");
  for (const problems of [one, seven, noThen, badMethod, otherStory]) {
    expect(rules(problems)).toEqual(["인수 기준"]);
  }
});

test("스토리에 요구사항, 스토리, 우선순위 줄이 있어야 한다", () => {
  const problems = check(
    REQUIREMENTS,
    STORIES.replace("- 우선순위: 필수\n", "").replace(
      "사용자로서, 비밀번호로 로그인하기를 원한다. 그래야 사용자가 자기 정보를 본다.",
      "로그인한다.",
    ),
  );

  expect(problems.map((problem) => problem.message)).toEqual([
    expect.stringContaining('"- 우선순위:" 줄이 없거나 비어 있다'),
    expect.stringContaining("[역할]로서"),
  ]);
});

test("제약 블록과 기타 블록에 필수 칸이 있어야 한다", () => {
  const block = (body: string) =>
    REQUIREMENTS.replace("없음\n\n## 범위 밖", `없음\n\n${body}\n\n## 범위 밖`);
  const complete = check(
    block(
      "### CN1\n\n- 종류: 제약\n- 내용: 시스템은 비밀번호를 8자 이상으로 받는다.\n- 출처: 보안 정책 문서\n- 근거: 짧은 비밀번호는 추측하기 쉽다.\n- 예시:\n  - 7자 → 거부\n  - 8자 → 저장\n- 판정 방법: 자동 테스트\n- 우선순위: 필수",
    ),
  );
  const noSource = check(
    block(
      "### CN1\n\n- 종류: 제약\n- 내용: 시스템은 세션을 쿠키에 저장한다.\n- 근거: 기존 시스템과 맞춘다.\n- 판정 방법: 검사\n- 우선순위: 중간",
    ),
  );
  const noBoundary = check(
    block(
      "### CN1\n\n- 종류: 제약\n- 내용: 시스템은 비밀번호를 8자 이상으로 받는다.\n- 출처: 보안 정책 문서\n- 근거: 짧은 비밀번호는 추측하기 쉽다.\n- 판정 방법: 자동 테스트\n- 우선순위: 필수",
    ),
  );
  const oneExample = check(
    block(
      "### ET1\n\n- 종류: 기타\n- 문장: 시스템은 오류 메시지를 한국어로 표시한다.\n- 근거: 사용자가 한국어를 쓴다.\n- 예시:\n  - 비밀번호가 틀림 → 한국어 안내\n- 판정 방법: 검사\n- 우선순위: 선택",
    ),
  );

  expect(complete).toEqual([]);
  expect(noSource.map((problem) => problem.message)).toEqual([
    expect.stringContaining('"출처" 칸이 없거나 비어 있다'),
    expect.stringContaining('"우선순위"의 값은'),
  ]);
  expect(noBoundary[0]?.message).toContain("경계값을 쓴 예시");
  expect(oneExample[0]?.message).toContain("예시를 2개 이상");
});

test("가정과 미정은 정해진 칸을 갖춰야 한다", () => {
  const assumption = check(
    REQUIREMENTS.replace(
      "## 가정\n\n없음",
      "## 가정\n\n- A1. 사용자는 이메일 주소를 하나만 가진다.",
    ),
  );
  const open = check(
    REQUIREMENTS.replace(
      "## 미정\n\n없음",
      "## 미정\n\n- T1. 로그인 실패 횟수의 상한\n  - 임시값: 5회\n  - 해결 방법: 사용자에게 묻는다\n  - 담당: 사용자\n  - 영향받는 요구사항: FR7",
    ),
  );
  const complete = check(
    REQUIREMENTS.replace(
      "## 가정\n\n없음\n\n## 미정\n\n없음",
      "## 가정\n\n- A1. 사용자는 이메일 주소를 하나만 가진다. 이유: 가입 화면이 하나만 받는다. 작성: 에이전트. 상태: 미확인\n\n## 미정\n\n- T1. 로그인 실패 횟수의 상한\n  - 임시값: 5회\n  - 해결 방법: 사용자에게 묻는다\n  - 담당: 사용자\n  - 기한: 정하지 않음\n  - 영향받는 요구사항: FR1",
    ),
  );

  expect(assumption[0]?.message).toContain('"이유:"');
  expect(open.map((problem) => problem.message)).toEqual([
    expect.stringContaining('"기한" 칸이 없거나 비어 있다'),
    expect.stringContaining("요구사항에 없는 ID를 가리킨다: FR7 (T1)"),
  ]);
  expect(complete).toEqual([]);
});

test("요구사항 문장의 금지 표현을 찾는다", () => {
  const cases: [string, string][] = [
    ["사용자가 로그인을 요청하면, 시스템은 로그인을 지원한다.", "V1"],
    ["사용자가 로그인을 요청하면, 시스템은 세션을 만들도록 한다.", "V2"],
    ["사용자가 로그인을 요청하면, 시스템은 세션을 만들어야 한다.", "V3"],
    ["사용자가 로그인을 요청하면, 시스템은 세션을 만들 수 있다.", "V5"],
    ["사용자가 로그아웃을 요청하면, 시스템은 해당 세션을 지운다.", "N2"],
    ["사용자가 가입을 요청하면, 시스템은 이름, 주소 등을 저장한다.", "N3"],
    ["사용자가 로그인을 요청하면, 시스템은 세션을 즉시 만든다.", "A1"],
    [
      "사용자가 로그인을 요청하면, 시스템은 세션을 1개부터 5개까지 만든다.",
      "A2",
    ],
    ["사용자가 로그인을 요청하면, 시스템은 약 5초 뒤에 세션을 만든다.", "A2"],
    ["로그인이 실패하면, 시스템은 이메일 또는 문자를 전송한다.", "C1"],
    ["사용자가 가입하거나 로그인하면, 시스템은 세션을 만든다.", "C1"],
  ];

  for (const [sentence, rule] of cases) {
    expect([sentence, rules(check(withRequirement(sentence)))]).toEqual([
      sentence,
      [rule],
    ]);
  }
});

test("금지 표현과 글자가 겹치는 말은 문제로 보지 않는다", () => {
  const sentences = [
    "사용자가 등록을 요청하면, 시스템은 기준일부터 판정일까지 지난 날 수를 저장한다.",
    "사용자가 계약 5건의 조회를 요청하면, 시스템은 계약 5건을 표시한다.",
    "사용자가 그림의 저장을 요청하면, 시스템은 그림을 저장한다.",
  ];

  for (const sentence of sentences) {
    expect([sentence, check(withRequirement(sentence))]).toEqual([
      sentence,
      [],
    ]);
  }
});

test("인수 기준의 Given, When, Then 줄에서도 금지 표현을 찾는다", () => {
  const problems = check(
    REQUIREMENTS,
    STORIES.replace(THEN, "- Then 시스템은 세션을 빠르게 만든다"),
  );

  expect(rules(problems)).toEqual(["A1"]);
  expect(problems[0]?.file).toBe("docs/work/add-login/stories.md");
});

test("용어집의 쓰지 않는 말을 찾는다", () => {
  mkdirSync(join(project, "docs"), { recursive: true });
  writeFileSync(
    join(project, "docs", "glossary.yaml"),
    "사용자:\n  정의: 가입을 마친 사람.\n  쓰지 않는 말: [유저, 회원]\n  상태: 확정\n",
  );

  const problems = check(
    withRequirement("유저가 로그인을 요청하면, 시스템은 세션을 만든다."),
  );

  expect(rules(problems)).toEqual(["용어"]);
  expect(problems[0]?.message).toContain("대신 쓸 용어: 사용자");
  expect(check()).toEqual([]);
});

test("문서의 해시는 내용이 바뀌면 달라진다", () => {
  writeSpec(project, WORK);
  const before = hashDocuments(project, WORK);
  writeSpec(project, WORK, `${REQUIREMENTS}\n`);
  const after = hashDocuments(project, WORK);

  expect(before.map((document) => document.path)).toEqual([
    "docs/work/add-login/requirements.md",
    "docs/work/add-login/stories.md",
  ]);
  expect(sameDocuments(before, before)).toBe(true);
  expect(sameDocuments(before, after)).toBe(false);
  expect(sameDocuments([], [])).toBe(false);
});
