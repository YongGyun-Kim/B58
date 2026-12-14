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
  summarizeSpec,
} from "../core/engine/spec.ts";
import {
  REQUIREMENTS,
  SMALL_REQUIREMENTS,
  STORIES,
  writeSpec,
} from "./helpers.ts";

const WORK = "add-login";
const EXAMPLES = join(import.meta.dir, "..", "docs", "requirements");
const FR1 =
  "- FR1. 사용자가 맞는 비밀번호로 로그인을 요청하면, 시스템은 세션을 만든다. [요청]";
const THEN = "- Then 시스템은 세션을 만든다";
const SMALL_THEN = "  - Then 시스템은 세션을 만든다\n";
const SMALL_METHOD = "  - 판정 방법: 자동 테스트\n";
const DECISION = [
  "- D1. 세션의 유효 기간은 14일로 한다.",
  "  - 이유: 사용자가 매일 다시 로그인하지 않는다.",
  "  - 근거: 시작값",
  "  - 버린 선택지: 30일. 기기를 잃어버렸을 때 다른 사람이 오래 쓴다.",
].join("\n");
const OPEN_ITEM = [
  "- T1. 로그인 실패 횟수의 상한",
  "  - 해결 방법: 보안 담당자에게 묻는다",
  "  - 담당: 사용자",
  "  - 빠지는 것: 로그인 실패 횟수에 따른 계정 잠금",
].join("\n");

let project = "";

function check(requirements = REQUIREMENTS, stories: string | null = STORIES) {
  writeSpec(project, WORK, requirements, stories);
  return checkSpec(project, WORK).problems;
}

function checkSmall(requirements = SMALL_REQUIREMENTS) {
  return check(requirements, null);
}

function rules(problems: { rule: string }[]): string[] {
  return [...new Set(problems.map((problem) => problem.rule))].sort();
}

function messages(problems: { message: string }[]): string[] {
  return problems.map((problem) => problem.message);
}

function withRequirement(sentence: string): string {
  return REQUIREMENTS.replace(FR1, `- FR1. ${sentence} [요청]`);
}

function withDecision(requirements: string, body = DECISION): string {
  return requirements.replace("## 결정\n\n없음", `## 결정\n\n${body}`);
}

function withOpenItem(body: string): string {
  return REQUIREMENTS.replace("## 미정\n\n없음", `## 미정\n\n${body}`);
}

function withBlock(requirements: string, body: string): string {
  return requirements.replace(
    "없음\n\n## 범위 밖",
    `없음\n\n${body}\n\n## 범위 밖`,
  );
}

function smallRequirement(id: number): string {
  return [
    `- FR${id}. 사용자가 ${id}번 메뉴를 누르면, 시스템은 ${id}번 화면을 표시한다. [요청]`,
    "  - Given 사용자가 로그인했다",
    `  - When 사용자가 ${id}번 메뉴를 누른다`,
    `  - Then 시스템은 ${id}번 화면을 표시한다`,
    "  - 판정 방법: 실행 확인",
  ].join("\n");
}

function withSmallRequirements(count: number): string {
  const extra = Array.from({ length: count - 2 }, (_, index) =>
    smallRequirement(index + 3),
  );
  return SMALL_REQUIREMENTS.replace(
    "\n\n### 비기능 요구사항",
    `\n${extra.join("\n")}\n\n### 비기능 요구사항`,
  );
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

test("요구사항 문서가 없으면 요구사항 문서의 문제만 알린다", () => {
  const { problems, documents } = checkSpec(project, WORK);

  expect(problems.map((problem) => problem.file)).toEqual([
    "docs/work/add-login/requirements.md",
  ]);
  expect(rules(problems)).toEqual(["파일"]);
  expect(documents).toEqual([]);
});

test("고정 섹션이 빠지거나 비거나 순서가 다르면 문제다", () => {
  const missing = check(REQUIREMENTS.replace("## 가정\n\n없음\n\n", ""));
  const noDecision = check(REQUIREMENTS.replace("## 결정\n\n없음\n\n", ""));
  const empty = check(REQUIREMENTS.replace("## 가정\n\n없음", "## 가정\n"));
  const swapped = check(
    REQUIREMENTS.replace(
      "## 가정\n\n없음\n\n## 미정\n\n없음\n",
      "## 미정\n\n없음\n\n## 가정\n\n없음\n",
    ),
  );
  const decisionLast = check(
    REQUIREMENTS.replace("## 결정\n\n없음\n\n", "").replace(
      "## 미정\n\n없음\n",
      "## 미정\n\n없음\n\n## 결정\n\n없음\n",
    ),
  );
  const extra = check(`${REQUIREMENTS}\n## 화면\n\n- 로그인 화면\n`);
  const nothingOut = check(REQUIREMENTS.replace("- 소셜 로그인", "없음"));

  expect(missing[0]?.message).toContain('"## 가정" 섹션이 없다');
  expect(noDecision[0]?.message).toContain('"## 결정" 섹션이 없다');
  expect(empty[0]?.message).toContain("비어 있다");
  expect(swapped[0]?.message).toContain("순서가 다르다");
  expect(decisionLast[0]?.message).toContain("순서가 다르다");
  expect(extra[0]?.message).toContain("정해진 섹션이 아니다");
  expect(nothingOut[0]?.message).toContain("하나 이상");
  for (const problems of [
    missing,
    noDecision,
    empty,
    swapped,
    decisionLast,
    extra,
    nothingOut,
  ]) {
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

test("제목 아래에 크기 줄이 있어야 하고 값은 작음이나 보통이다", () => {
  const missing = check(REQUIREMENTS.replace("크기: 보통\n\n", ""));
  const wrong = check(REQUIREMENTS.replace("크기: 보통", "크기: 중간"));
  const inSection = check(
    REQUIREMENTS.replace("크기: 보통\n\n", "").replace(
      "## 목적\n\n",
      "## 목적\n\n크기: 보통\n\n",
    ),
  );
  const twice = check(
    REQUIREMENTS.replace("크기: 보통", "크기: 보통\n\n크기: 작음"),
  );

  expect(messages(missing)).toEqual([
    expect.stringContaining('"크기: 작음"이나 "크기: 보통"'),
  ]);
  expect(messages(wrong)).toEqual([
    expect.stringContaining('크기의 값은 작음, 보통 중 하나다: "중간"'),
  ]);
  expect(messages(inSection)).toEqual([
    expect.stringContaining('첫 "##" 섹션 앞에'),
  ]);
  expect(messages(twice)).toEqual([
    expect.stringContaining("크기 줄이 두 번 나온다"),
  ]);
  for (const problems of [missing, wrong, inSection, twice]) {
    expect(rules(problems)).toEqual(["크기"]);
  }
});

test("기능 요구사항의 주체가 시스템이 아니면 문제다", () => {
  const problems = check(withRequirement("사용자는 로그인을 요청한다."));

  expect(rules(problems)).toEqual(["S5"]);
  expect(problems[0]?.line).toBe(17);
});

test("비기능 요구사항에 수치와 범위 표현이 없으면 문제다", () => {
  const withNfr = (sentence: string) =>
    REQUIREMENTS.replace(
      "### 비기능 요구사항\n\n없음",
      `### 비기능 요구사항\n\n- NFR1. ${sentence}`,
    );
  const stories = STORIES.replace("- 요구사항: FR1", "- 요구사항: FR1, NFR1");

  const vague = check(
    withNfr("시스템은 로그인 요청을 받은 시점부터 세션을 만든다. [요청]"),
    stories,
  );
  const measured = check(
    withNfr(
      "시스템은 로그인 요청을 받은 시점부터 2초 이하에 세션을 만든다. [요청]",
    ),
    stories,
  );

  expect(rules(vague)).toEqual(["NFR"]);
  expect(measured).toEqual([]);
});

test("출처 표시의 결정 ID는 비기능 요구사항의 수치로 세지 않는다", () => {
  const problems = check(
    withDecision(
      REQUIREMENTS.replace(
        "### 비기능 요구사항\n\n없음",
        "### 비기능 요구사항\n\n- NFR1. 시스템은 로그인 요청을 받은 시점부터 이하에 세션을 만든다. [D1]",
      ),
    ),
    STORIES.replace("- 요구사항: FR1", "- 요구사항: FR1, NFR1"),
  );

  expect(rules(problems)).toEqual(["NFR"]);
});

test("요구사항 문장 끝에 출처를 쓰고 결정 ID는 결정 섹션에 있어야 한다", () => {
  const none = check(REQUIREMENTS.replace(" [요청]", ""));
  const afterPeriod = check(REQUIREMENTS.replace("[요청]", "[요청]."));
  const unknownWord = check(REQUIREMENTS.replace("[요청]", "[요청, 사용자]"));
  const unknownDecision = check(REQUIREMENTS.replace("[요청]", "[요청, D2]"));
  const cited = check(
    withDecision(REQUIREMENTS).replace("[요청]", "[요청, 답, D1]"),
  );

  expect(messages(none)).toEqual([
    expect.stringContaining("FR1의 문장 끝에 출처를 쓴다"),
  ]);
  expect(messages(afterPeriod)).toEqual([
    expect.stringContaining("FR1의 문장 끝에 출처를 쓴다"),
  ]);
  expect(messages(unknownWord)).toEqual([
    expect.stringContaining('쓸 수 없는 값이 있다: "사용자"'),
  ]);
  expect(messages(unknownDecision)).toEqual([
    expect.stringContaining('"결정"에 없는 ID를 가리킨다: D2'),
  ]);
  for (const problems of [none, afterPeriod, unknownWord, unknownDecision]) {
    expect(rules(problems)).toEqual(["출처"]);
  }
  expect(cited).toEqual([]);
});

test("근거가 조사인 결정은 이유에 본 파일이나 주소를 쓴다", () => {
  const research = (reason: string) =>
    check(
      withDecision(
        REQUIREMENTS,
        DECISION.replace("근거: 시작값", "근거: 조사").replace(
          "사용자가 매일 다시 로그인하지 않는다.",
          reason,
        ),
      ),
    );

  expect(
    research("다른 서비스도 14일을 쓴다.").map(({ rule }) => rule),
  ).toEqual(["결정"]);
  expect(research("다른 서비스도 14일을 쓴다.")[0]?.message).toContain(
    "본 파일의 경로나 주소",
  );
  expect(
    research("기존 세션 코드가 14일을 쓴다. 본 파일: `auth/session.ts`"),
  ).toEqual([]);
  expect(research("기존 세션 코드가 14일을 쓴다(auth/session.ts).")).toEqual(
    [],
  );
  expect(
    research("표준 문서가 14일을 권한다. https://example.com/session"),
  ).toEqual([]);
});

test("결정에는 이유, 근거, 버린 선택지를 쓰고 근거는 넷 중 하나다", () => {
  const uncited = check(withDecision(REQUIREMENTS));
  const listed = check(
    withDecision(
      REQUIREMENTS,
      DECISION.replace(
        "  - 버린 선택지: 30일. 기기를 잃어버렸을 때 다른 사람이 오래 쓴다.",
        "  - 버린 선택지:\n    - 30일. 기기를 잃어버렸을 때 다른 사람이 오래 쓴다.\n    - 1일. 사용자가 매일 다시 로그인한다.",
      ),
    ),
  );
  const noRejected = check(
    withDecision(REQUIREMENTS, DECISION.replace(/\n {2}- 버린 선택지: .*/, "")),
  );
  const badBasis = check(
    withDecision(REQUIREMENTS, DECISION.replace("근거: 시작값", "근거: 추측")),
  );
  const twice = check(withDecision(REQUIREMENTS, `${DECISION}\n${DECISION}`));
  const unnumbered = check(
    withDecision(REQUIREMENTS, "- 세션의 유효 기간은 14일로 한다."),
  );

  expect(uncited).toEqual([]);
  expect(listed).toEqual([]);
  expect(messages(noRejected)).toEqual([
    expect.stringContaining(
      '"버린 선택지" 칸이 없거나 비어 있다. D1 바로 아래에 들여 써서',
    ),
  ]);
  expect(messages(badBasis)).toEqual([
    expect.stringContaining('"근거"는 목적, 제약, 조사, 시작값 중 하나다'),
  ]);
  expect(rules(noRejected)).toEqual(["결정"]);
  expect(rules(badBasis)).toEqual(["결정"]);
  expect(messages(twice)).toEqual([
    expect.stringContaining("같은 ID가 두 번 나온다: D1"),
  ]);
  expect(rules(unnumbered)).toEqual(["형식"]);
});

test("같은 ID를 두 번 쓰면 문제다", () => {
  const problems = check(
    REQUIREMENTS.replace(
      FR1,
      `${FR1}\n- FR1. 사용자가 로그아웃을 요청하면, 시스템은 세션을 지운다. [요청]`,
    ),
  );

  expect(rules(problems)).toEqual(["ID"]);
});

test("크기가 보통이면 스토리 문서가 있어야 한다", () => {
  const problems = check(REQUIREMENTS, null);

  expect(problems).toEqual([
    {
      file: "docs/work/add-login/stories.md",
      line: 1,
      rule: "파일",
      message: expect.stringContaining("스토리 문서가 없다"),
    },
  ]);
});

test("요구사항마다 스토리가 있어야 하고 스토리는 있는 요구사항만 가리킨다", () => {
  const uncovered = check(
    REQUIREMENTS.replace(
      FR1,
      `${FR1}\n- FR2. 사용자가 로그아웃을 요청하면, 시스템은 세션을 지운다. [요청]`,
    ),
  );
  const unknown = check(
    REQUIREMENTS,
    STORIES.replace("- 요구사항: FR1", "- 요구사항: FR1, FR9, C-NFR1"),
  );

  expect(messages(uncovered)).toEqual([
    expect.stringContaining("다루는 스토리가 없는 요구사항이다: FR2"),
  ]);
  expect(messages(unknown)).toEqual([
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
  const twoMethods = check(
    REQUIREMENTS,
    STORIES.replace(
      "- 판정 방법: 자동 테스트",
      "- 판정 방법: 자동 테스트\n- 판정 방법: 실행 확인",
    ),
  );
  const otherStory = check(
    REQUIREMENTS,
    STORIES.replace("### AC1.1.2", "### AC2.1.2"),
  );

  expect(one[0]?.message).toContain("인수 기준이 1개다");
  expect(seven[0]?.message).toContain("인수 기준이 7개다");
  expect(noThen[0]?.message).toContain("Then 줄이 없다");
  expect(badMethod[0]?.message).toContain("판정 방법");
  expect(twoMethods[0]?.message).toContain("판정 방법 줄이 2개다");
  expect(otherStory[0]?.message).toContain("AC2.1.2 (스토리 US1.1)");
  for (const problems of [
    one,
    seven,
    noThen,
    badMethod,
    twoMethods,
    otherStory,
  ]) {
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

  expect(messages(problems)).toEqual([
    expect.stringContaining('"- 우선순위:" 줄이 없거나 비어 있다'),
    expect.stringContaining("[역할]로서"),
  ]);
});

test("제약 블록과 기타 블록에 필수 칸이 있어야 한다", () => {
  const complete = check(
    withBlock(
      REQUIREMENTS,
      "### CN1\n\n- 종류: 제약\n- 내용: 시스템은 비밀번호를 8자 이상으로 받는다.\n- 출처: 보안 정책 문서\n- 근거: 짧은 비밀번호는 추측하기 쉽다.\n- 예시:\n  - 7자 → 거부\n  - 8자 → 저장\n- 판정 방법: 자동 테스트\n- 우선순위: 필수",
    ),
  );
  const noSource = check(
    withBlock(
      REQUIREMENTS,
      "### CN1\n\n- 종류: 제약\n- 내용: 시스템은 세션을 쿠키에 저장한다.\n- 근거: 기존 시스템과 맞춘다.\n- 판정 방법: 실행 확인\n- 우선순위: 중간",
    ),
  );
  const noBoundary = check(
    withBlock(
      REQUIREMENTS,
      "### CN1\n\n- 종류: 제약\n- 내용: 시스템은 비밀번호를 8자 이상으로 받는다.\n- 출처: 보안 정책 문서\n- 근거: 짧은 비밀번호는 추측하기 쉽다.\n- 판정 방법: 자동 테스트\n- 우선순위: 필수",
    ),
  );
  const oneExample = check(
    withBlock(
      REQUIREMENTS,
      "### ET1\n\n- 종류: 기타\n- 문장: 시스템은 오류 메시지를 한국어로 표시한다.\n- 근거: 사용자가 한국어를 쓴다.\n- 예시:\n  - 비밀번호가 틀림 → 한국어 안내\n- 판정 방법: 사용자 확인\n- 우선순위: 선택",
    ),
  );

  expect(complete).toEqual([]);
  expect(messages(noSource)).toEqual([
    expect.stringContaining('"출처" 칸이 없거나 비어 있다'),
    expect.stringContaining('"우선순위"의 값은'),
  ]);
  expect(noBoundary[0]?.message).toContain("경계값을 쓴 예시");
  expect(oneExample[0]?.message).toContain("예시를 2개 이상");
});

test("판정 방법은 자동 테스트, 실행 확인, 사용자 확인 중 하나다", () => {
  const block = (method: string) =>
    check(
      withBlock(
        REQUIREMENTS,
        `### CN1\n\n- 종류: 제약\n- 내용: 시스템은 세션을 쿠키에 저장한다.\n- 출처: 기존 시스템\n- 근거: 기존 시스템과 맞춘다.\n- 판정 방법: ${method}\n- 우선순위: 필수`,
      ),
    );
  const criterion = (method: string) =>
    check(
      REQUIREMENTS,
      STORIES.replace("- 판정 방법: 자동 테스트", `- 판정 방법: ${method}`),
    );

  for (const method of ["자동 테스트", "실행 확인", "사용자 확인"]) {
    expect([method, block(method), criterion(method)]).toEqual([
      method,
      [],
      [],
    ]);
  }
  for (const method of ["시연", "검사", "분석"]) {
    expect([method, messages(block(method))]).toEqual([
      method,
      [
        expect.stringContaining(
          '"판정 방법"의 값은 자동 테스트, 실행 확인, 사용자 확인 중 하나다',
        ),
      ],
    ]);
    expect([method, rules(criterion(method))]).toEqual([method, ["인수 기준"]]);
  }
});

test("가정은 사실과 이유를 한 줄에 쓴다", () => {
  const withAssumption = (body: string) =>
    check(REQUIREMENTS.replace("## 가정\n\n없음", `## 가정\n\n${body}`));

  const complete = withAssumption(
    "- A1. 사용자는 이메일 주소를 하나만 가진다. 이유: 가입 화면이 이메일 주소를 하나만 받는다.",
  );
  const noReason = withAssumption(
    "- A1. 사용자는 이메일 주소를 하나만 가진다.",
  );
  const emptyReason = withAssumption(
    "- A1. 사용자는 이메일 주소를 하나만 가진다. 이유:",
  );

  expect(complete).toEqual([]);
  expect(noReason[0]?.message).toContain('"이유:"');
  expect(rules(noReason)).toEqual(["형식"]);
  expect(rules(emptyReason)).toEqual(["형식"]);
});

test("미정에는 해결 방법, 담당, 빠지는 것만 쓴다", () => {
  const complete = check(withOpenItem(OPEN_ITEM));
  const noOwner = check(
    withOpenItem(OPEN_ITEM.replace("\n  - 담당: 사용자", "")),
  );
  const withDefault = check(
    withOpenItem(`${OPEN_ITEM}\n  - 임시값: 5회\n  - 기한: 정하지 않음`),
  );
  const noExcluded = check(
    withOpenItem(OPEN_ITEM.replace(/\n {2}- 빠지는 것: .*/, "")),
  );
  const oldField = check(
    withOpenItem(
      OPEN_ITEM.replace(/- 빠지는 것: .*/, "- 영향받는 요구사항: FR1"),
    ),
  );

  expect(complete).toEqual([]);
  expect(messages(noOwner)).toEqual([
    expect.stringContaining('T1에 "담당" 칸이 없거나 비어 있다'),
  ]);
  expect(messages(withDefault)).toEqual([
    expect.stringContaining('칸만 쓴다: "임시값"'),
    expect.stringContaining('칸만 쓴다: "기한"'),
  ]);
  expect(messages(noExcluded)).toEqual([
    expect.stringContaining('T1에 "빠지는 것" 칸이 없거나 비어 있다'),
  ]);
  expect(messages(oldField)).toEqual([
    expect.stringContaining('T1에 "빠지는 것" 칸이 없거나 비어 있다'),
    expect.stringContaining('칸만 쓴다: "영향받는 요구사항"'),
  ]);
  for (const problems of [noOwner, withDefault, noExcluded, oldField]) {
    expect(rules(problems)).toEqual(["형식"]);
  }
});

test("크기가 작음이면 스토리 문서 없이 통과하고 스토리 문서가 있으면 문제다", () => {
  const alone = checkSmall();
  const withStories = check(SMALL_REQUIREMENTS, STORIES);

  expect(alone).toEqual([]);
  expect(withStories).toEqual([
    {
      file: "docs/work/add-login/stories.md",
      line: 1,
      rule: "파일",
      message: "크기가 작음이면 스토리 문서를 쓰지 않는다. 파일을 지운다.",
    },
  ]);
});

test("크기가 작음이면 요구사항마다 Given, When, Then, 판정 방법 줄이 있어야 한다", () => {
  const noThen = checkSmall(SMALL_REQUIREMENTS.replace(SMALL_THEN, ""));
  const noMethod = checkSmall(SMALL_REQUIREMENTS.replace(SMALL_METHOD, ""));
  const twoMethods = checkSmall(
    SMALL_REQUIREMENTS.replace(
      SMALL_METHOD,
      `${SMALL_METHOD}  - 판정 방법: 실행 확인\n`,
    ),
  );
  const oldMethod = checkSmall(
    SMALL_REQUIREMENTS.replace(SMALL_METHOD, "  - 판정 방법: 시연\n"),
  );
  const otherLine = checkSmall(
    SMALL_REQUIREMENTS.replace(SMALL_METHOD, `${SMALL_METHOD}  - 근거: 보안\n`),
  );
  const nothing = checkSmall(
    SMALL_REQUIREMENTS.replace(
      /(\[요청\])\n {2}- Given 가입한 사용자가 있다\n.*\n.*\n.*\n/,
      "$1\n",
    ),
  );

  expect(messages(noThen)).toEqual([
    expect.stringContaining("FR1 아래에 Then 줄이 없다"),
  ]);
  expect(messages(noMethod)).toEqual([
    expect.stringContaining('FR1 아래의 "- 판정 방법:"에'),
  ]);
  expect(messages(twoMethods)).toEqual([
    expect.stringContaining("FR1 아래에 판정 방법 줄이 2개다"),
  ]);
  expect(messages(oldMethod)).toEqual([
    expect.stringContaining("자동 테스트, 실행 확인, 사용자 확인 중 하나"),
  ]);
  expect(messages(otherLine)).toEqual([
    expect.stringContaining(
      "FR1 아래에는 Given, When, Then, 판정 방법 줄만 쓴다",
    ),
  ]);
  expect(messages(nothing)).toEqual([
    expect.stringContaining("FR1 아래에 Given, When, Then 줄이 없다"),
    expect.stringContaining('FR1 아래의 "- 판정 방법:"에'),
  ]);
  for (const problems of [
    noThen,
    noMethod,
    twoMethods,
    oldMethod,
    otherLine,
    nothing,
  ]) {
    expect(rules(problems)).toEqual(["확인 방법"]);
  }
});

test("크기가 작음이면 요구사항 아래의 Given, When, Then 줄에서도 금지 표현을 찾는다", () => {
  const problems = checkSmall(
    SMALL_REQUIREMENTS.replace(
      SMALL_THEN,
      "  - Then 시스템은 세션을 즉시 만든다\n",
    ),
  );

  expect(rules(problems)).toEqual(["A1"]);
});

test("크기가 작음이면 기능 요구사항과 비기능 요구사항이 10개 이하다", () => {
  const ten = checkSmall(withSmallRequirements(10));
  const eleven = checkSmall(withSmallRequirements(11));
  const tenWithBlock = checkSmall(
    withBlock(
      withSmallRequirements(10),
      "### ET1\n\n- 종류: 기타\n- 문장: 시스템은 오류 메시지를 한국어로 표시한다.\n- 근거: 사용자가 한국어를 쓴다.\n- 예시:\n  - 비밀번호가 틀림 → 한국어 안내\n  - 이메일 주소가 없음 → 한국어 안내\n- 판정 방법: 실행 확인\n- 우선순위: 필수",
    ),
  );

  expect(ten).toEqual([]);
  expect(tenWithBlock).toEqual([]);
  expect(messages(eleven)).toEqual([
    expect.stringContaining(
      "크기가 작음인데 기능 요구사항과 비기능 요구사항이 11개다",
    ),
  ]);
  expect(rules(eleven)).toEqual(["크기"]);
});

test("크기가 보통이면 요구사항 아래에 Given, When, Then, 판정 방법 줄을 쓰지 않는다", () => {
  const problems = check(
    REQUIREMENTS.replace(FR1, `${FR1}\n  - Given 가입한 사용자가 있다`),
  );

  expect(messages(problems)).toEqual([
    expect.stringContaining(
      "크기가 보통이면 FR1 아래에 Given, When, Then, 판정 방법 줄을 쓰지 않는다",
    ),
  ]);
  expect(rules(problems)).toEqual(["확인 방법"]);
});

test("크기가 보통이면 기능 요구사항과 비기능 요구사항이 30개 이하다", () => {
  const withCount = (count: number) => {
    const ids = Array.from({ length: count }, (_, index) => index + 1);
    const lines = ids.map(
      (id) =>
        `- FR${id}. 사용자가 ${id}번 메뉴를 누르면, 시스템은 ${id}번 화면을 표시한다. [요청]`,
    );
    return check(
      REQUIREMENTS.replace(FR1, lines.join("\n")),
      STORIES.replace(
        "- 요구사항: FR1",
        `- 요구사항: ${ids.map((id) => `FR${id}`).join(", ")}`,
      ),
    );
  };

  const thirty = withCount(30);
  const thirtyOne = withCount(31);

  expect(thirty).toEqual([]);
  expect(messages(thirtyOne)).toEqual([
    expect.stringContaining("기능 요구사항과 비기능 요구사항이 31개다"),
  ]);
  expect(rules(thirtyOne)).toEqual(["크기"]);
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

test("Then 줄에 볼 수 없는 결과를 쓰면 문제다", () => {
  const natural = check(
    REQUIREMENTS,
    STORIES.replace(THEN, "- Then 시스템은 세션을 자연스럽게 이어 간다"),
  );
  const looksLike = checkSmall(
    SMALL_REQUIREMENTS.replace(
      SMALL_THEN,
      "  - Then 화면은 로그인한 것처럼 보인다\n",
    ),
  );
  const givenAndWhen = check(
    REQUIREMENTS,
    STORIES.replace(
      "- Given 가입한 사용자가 있다\n- When 사용자가 맞는 비밀번호로",
      "- Given 화면이 자연스럽게 열려 있다\n- When 사용자가 로그인한 것처럼 보인 뒤에 맞는 비밀번호로",
    ),
  );
  const sentence = check(
    withRequirement(
      "사용자가 로그인을 요청하면, 시스템은 자연스러운 화면 전환으로 첫 화면을 표시한다.",
    ),
  );

  expect(messages(natural)).toEqual([
    expect.stringContaining('"자연스럽": 볼 수 있는 결과를 쓴다'),
  ]);
  expect(messages(looksLike)).toEqual([
    expect.stringContaining('"처럼 보인": 볼 수 있는 결과를 쓴다'),
  ]);
  expect(rules(natural)).toEqual(["Then"]);
  expect(rules(looksLike)).toEqual(["Then"]);
  expect(givenAndWhen).toEqual([]);
  expect(sentence).toEqual([]);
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

test("크기가 작음인 문서의 요약은 요구사항마다 기준을 하나씩 만든다", () => {
  writeSpec(project, WORK, SMALL_REQUIREMENTS, null);

  expect(summarizeSpec(project, WORK)).toEqual({
    size: "작음",
    purpose:
      "가입한 사용자는 이메일 주소와 비밀번호로 로그인해서 자기 정보를 보려고 한다.",
    requirements: [
      {
        id: "FR1",
        text: "사용자가 맞는 비밀번호로 로그인을 요청하면, 시스템은 세션을 만든다.",
        sources: ["요청"],
      },
      {
        id: "FR2",
        text: '사용자가 틀린 비밀번호로 로그인을 요청하면, 시스템은 "비밀번호를 다시 확인해 주세요" 문구를 표시한다.',
        sources: ["요청", "D1"],
      },
    ],
    outOfScope: ["소셜 로그인"],
    decisions: [
      {
        id: "D1",
        text: '틀린 비밀번호의 안내 문구는 "비밀번호를 다시 확인해 주세요"로 한다.',
        reason: "이메일 주소가 가입되어 있는지 알리지 않는다.",
        basis: "시작값",
        rejected:
          '"비밀번호가 틀렸어요". 이메일 주소가 가입되어 있다는 것을 알린다.',
      },
    ],
    counts: { functional: 2, nonFunctional: 0, constraints: 0, others: 0 },
    declared: {
      entrances: [],
      data: [],
      dependencies: [],
      lines: { entrances: "없음", data: "없음", dependencies: "없음" },
      fieldLines: { entrances: 38, data: 39, dependencies: 40 },
    },
    methods: { "자동 테스트": 1, "실행 확인": 0, "사용자 확인": 1 },
    criteria: [
      {
        id: "FR1",
        requirements: ["FR1"],
        method: "자동 테스트",
        given: ["가입한 사용자가 있다"],
        when: ["사용자가 맞는 비밀번호로 로그인을 요청한다"],
        then: ["시스템은 세션을 만든다"],
      },
      {
        id: "FR2",
        requirements: ["FR2"],
        method: "사용자 확인",
        given: ["가입한 사용자가 있다"],
        when: ["사용자가 틀린 비밀번호로 로그인을 요청한다"],
        then: ["사용자가 문구를 읽고 비밀번호를 다시 입력할 것을 안다"],
      },
    ],
    assumptions: [
      {
        id: "A1",
        text: "사용자는 이메일 주소를 하나만 가진다. 이유: 가입 화면이 이메일 주소를 하나만 받는다.",
      },
    ],
    openItems: [
      {
        id: "T1",
        text: "로그인 실패 횟수의 상한",
        excluded: "로그인 실패 횟수에 따른 계정 잠금",
      },
    ],
    terms: [],
    stories: [],
    blocks: [],
  });
});

test("크기가 보통인 문서의 요약은 인수 기준과 블록을 기준으로 쓴다", () => {
  const requirements = withBlock(
    withDecision(REQUIREMENTS).replace(
      "## 미정\n\n없음",
      `## 미정\n\n${OPEN_ITEM}`,
    ),
    "### CN1\n\n- 종류: 제약\n- 내용: 시스템은 로그인 화면을 사내 디자인 지침의 색으로 표시한다.\n- 출처: 디자인 팀\n- 근거: 다른 화면과 맞춘다.\n- 판정 방법: 사용자 확인\n- 우선순위: 필수",
  ).replace(
    "### 비기능 요구사항\n\n없음",
    "### 비기능 요구사항\n\n- NFR1. 시스템은 로그인 요청을 받은 시점부터 2초 이하에 세션을 만든다. [D1]",
  );
  writeSpec(
    project,
    WORK,
    requirements,
    STORIES.replace("- 요구사항: FR1", "- 요구사항: FR1, NFR1").replace(
      "- 판정 방법: 자동 테스트",
      "- 판정 방법: 실행 확인",
    ),
  );

  const summary = summarizeSpec(project, WORK);

  expect(summary).toMatchObject({
    size: "보통",
    requirements: [
      {
        id: "FR1",
        text: "사용자가 맞는 비밀번호로 로그인을 요청하면, 시스템은 세션을 만든다.",
        sources: ["요청"],
      },
      {
        id: "NFR1",
        text: "시스템은 로그인 요청을 받은 시점부터 2초 이하에 세션을 만든다.",
        sources: ["D1"],
      },
    ],
    outOfScope: ["소셜 로그인"],
    counts: { functional: 1, nonFunctional: 1, constraints: 1, others: 0 },
    methods: { "자동 테스트": 1, "실행 확인": 1, "사용자 확인": 1 },
    decisions: [{ id: "D1", basis: "시작값" }],
    openItems: [
      {
        id: "T1",
        text: "로그인 실패 횟수의 상한",
        excluded: "로그인 실패 횟수에 따른 계정 잠금",
      },
    ],
  });
  expect(summary?.stories).toEqual([
    {
      id: "US1.1",
      text: "사용자로서, 비밀번호로 로그인하기를 원한다. 그래야 사용자가 자기 정보를 본다.",
      requirements: ["FR1", "NFR1"],
      priority: "필수",
    },
  ]);
  expect(summary?.blocks).toEqual([
    {
      id: "CN1",
      fields: {
        종류: "제약",
        내용: "시스템은 로그인 화면을 사내 디자인 지침의 색으로 표시한다.",
        출처: "디자인 팀",
        근거: "다른 화면과 맞춘다.",
        "판정 방법": "사용자 확인",
        우선순위: "필수",
      },
    },
  ]);
  expect(summary?.criteria).toEqual([
    {
      id: "AC1.1.1",
      requirements: ["FR1", "NFR1"],
      method: "실행 확인",
      given: ["가입한 사용자가 있다"],
      when: ["사용자가 맞는 비밀번호로 로그인을 요청한다"],
      then: ["시스템은 세션을 만든다"],
    },
    {
      id: "AC1.1.2",
      requirements: ["FR1", "NFR1"],
      method: "자동 테스트",
      given: ["가입한 사용자가 있다"],
      when: ["사용자가 틀린 비밀번호로 로그인을 요청한다"],
      then: ["시스템은 세션을 만들지 않는다"],
    },
    {
      id: "CN1",
      requirements: ["CN1"],
      method: "사용자 확인",
      given: [],
      when: [],
      then: ["시스템은 로그인 화면을 사내 디자인 지침의 색으로 표시한다."],
    },
  ]);
});

test("버린 선택지를 목록으로 쓰면 요약에서 줄을 나눠 잇는다", () => {
  writeSpec(
    project,
    WORK,
    withDecision(
      REQUIREMENTS,
      DECISION.replace(
        "  - 버린 선택지: 30일. 기기를 잃어버렸을 때 다른 사람이 오래 쓴다.",
        "  - 버린 선택지:\n    - 30일. 위험이 크다.\n    - 1일. 매일 다시 로그인한다.",
      ),
    ),
  );

  expect(summarizeSpec(project, WORK)?.decisions[0]?.rejected).toBe(
    "30일. 위험이 크다.\n1일. 매일 다시 로그인한다.",
  );
});

test("형식 검사가 문제를 찾으면 요약을 만들지 않는다", () => {
  expect(summarizeSpec(project, WORK)).toBeNull();

  writeSpec(project, WORK, REQUIREMENTS.replace("크기: 보통\n\n", ""));
  expect(summarizeSpec(project, WORK)).toBeNull();

  writeSpec(project, WORK, SMALL_REQUIREMENTS);
  expect(summarizeSpec(project, WORK)).toBeNull();
});

test("요구사항 섹션에서 정해진 자리 밖에 쓴 항목은 형식 문제다", () => {
  const extra = "사용자가 로그아웃을 요청하면, 시스템은 세션을 지운다. [요청]";
  const twice = checkSmall(
    SMALL_REQUIREMENTS.replace(
      "\n\n### 비기능 요구사항",
      `\n\n### 기능 요구사항\n\n${smallRequirement(3)}\n\n### 비기능 요구사항`,
    ),
  );
  const twiceNonFunctional = checkSmall(
    SMALL_REQUIREMENTS.replace(
      "### 비기능 요구사항\n\n없음",
      "### 비기능 요구사항\n\n없음\n\n### 비기능 요구사항\n\n없음",
    ),
  );
  const markers = ["* FR3.", "1. FR3.", " - FR3."].map((marker) =>
    check(REQUIREMENTS.replace(FR1, `${FR1}\n${marker} ${extra}`)),
  );
  const beforeSubsection = check(
    REQUIREMENTS.replace(
      "## 요구사항\n\n### 기능 요구사항",
      `## 요구사항\n\n- FR7. ${extra}\n\n### 기능 요구사항`,
    ),
  );

  for (const problems of [twice, twiceNonFunctional]) {
    expect(problems.map(({ rule }) => rule)).toContain("섹션");
    expect(messages(problems).join("\n")).toContain("두 번 나온다");
  }
  for (const problems of markers) {
    expect(problems.map(({ rule, line }) => [rule, line])).toContainEqual([
      "형식",
      18,
    ]);
  }
  expect(beforeSubsection.map(({ rule }) => rule)).toContain("형식");
  expect(messages(beforeSubsection).join("\n")).toContain("### 기능 요구사항");
});

test("값이 한 줄인 칸은 값을 같은 줄에 써야 한다", () => {
  const nested = (requirements: string, stories: string | null = STORIES) =>
    messages(check(requirements, stories)).join("\n");
  const block = (field: string, value: string) =>
    withBlock(
      REQUIREMENTS,
      "### CN1\n\n- 종류: 제약\n- 내용: 시스템은 세션을 쿠키에 저장한다.\n- 출처: 기존 시스템\n- 근거: 기존 시스템과 맞춘다.\n- 판정 방법: 실행 확인\n- 우선순위: 필수".replace(
        new RegExp(`- ${field}: .*`),
        `- ${field}:\n  - ${value}`,
      ),
    );

  expect(
    nested(
      withDecision(
        REQUIREMENTS,
        DECISION.replace("  - 근거: 시작값", "  - 근거:\n    - 아무 말"),
      ),
    ),
  ).toContain('"근거"의 값은 같은 줄에 쓴다');
  for (const [field, value] of [
    ["판정 방법", "자동 테스트"],
    ["우선순위", "아무거나"],
    ["종류", "제약"],
  ] as const) {
    expect([field, nested(block(field, value))]).toEqual([
      field,
      expect.stringContaining(`"${field}"의 값은 같은 줄에 쓴다`),
    ]);
  }
  expect(
    nested(
      REQUIREMENTS,
      STORIES.replace("- 우선순위: 필수", "- 우선순위:\n  - 필수"),
    ),
  ).toContain('"우선순위"의 값은 같은 줄에 쓴다');
  expect(
    nested(
      REQUIREMENTS,
      STORIES.replace(
        "- 판정 방법: 자동 테스트",
        "- 판정 방법:\n  - 자동 테스트",
      ),
    ),
  ).toContain("판정 방법");
  writeSpec(project, WORK, block("판정 방법", "자동 테스트"), STORIES);
  expect(summarizeSpec(project, WORK)).toBeNull();
});

test("근거가 조사인 결정은 한글 경로와 확장자 없는 경로를 받고 약어와 버전은 받지 않는다", () => {
  const research = (reason: string) =>
    check(
      withDecision(
        REQUIREMENTS,
        DECISION.replace("근거: 시작값", "근거: 조사").replace(
          "사용자가 매일 다시 로그인하지 않는다.",
          reason,
        ),
      ),
    );

  for (const reason of [
    "docs/작업/요구사항.md를 읽었다.",
    "src/components/Button 폴더를 읽었다.",
    "`Makefile`을 읽었다.",
    "기존 설정 파일(세션설정.yaml)을 읽었다.",
  ]) {
    expect([reason, research(reason)]).toEqual([reason, []]);
  }
  for (const reason of [
    "e.g. 여러 곳을 보았다.",
    "버전 1.x에서 그렇게 한다.",
    "Makefile을 읽었다.",
  ]) {
    expect([reason, rules(research(reason))]).toEqual([reason, ["결정"]]);
  }
  expect(research("Makefile을 읽었다.")[0]?.message).toContain("백틱");
});

test("탭으로 들여 쓴 칸도 들여쓰기로 읽는다", () => {
  const tabbed = withDecision(
    REQUIREMENTS,
    DECISION.replaceAll("  - ", "\t- "),
  );
  const smallTabbed = SMALL_REQUIREMENTS.replaceAll("\n  - ", "\n\t- ");

  expect(check(tabbed)).toEqual([]);
  expect(checkSmall(smallTabbed)).toEqual([]);
});
