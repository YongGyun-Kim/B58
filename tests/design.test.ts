import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  conventionFacts,
  hasProductCode,
  readConventions,
} from "../core/engine/conventions.ts";
import { designConditions, mapNameOf } from "../core/engine/design.ts";
import { checkSpec } from "../core/engine/spec.ts";
import {
  approveCurrent,
  b58,
  checkOf,
  CONVENTIONS,
  makeEmptyProject,
  makeProject,
  requestApproval,
  SMALL_REQUIREMENTS,
  writeConventions,
  writeSpec,
} from "./helpers.ts";

const WORK = "add-login";
const NO_CHANGES = "- 입구: 없음\n- 데이터: 없음\n- 의존성: 없음";
const DESIGN = `docs/work/${WORK}/design.md`;
const CONTRACT = `docs/work/${WORK}/contract.md`;

let project = "";

beforeEach(() => {
  project = makeProject();
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

function write(path: string, content: string): void {
  mkdirSync(join(project, path, ".."), { recursive: true });
  writeFileSync(join(project, path), content);
}

function git(...args: string[]): void {
  const result = spawnSync(
    "git",
    [
      "-c",
      "user.name=b58",
      "-c",
      "user.email=b58@example.com",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd: project, encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(result.stderr);
}

function commitAll(message: string): void {
  git("add", ".");
  git("commit", "-q", "-m", message);
}

// "바뀌는 곳"의 세 줄을 바꾼 작음 크기의 요구사항 문서다.
function declare(
  entrances: string,
  data = "없음",
  dependencies = "없음",
): string {
  return SMALL_REQUIREMENTS.replace(
    NO_CHANGES,
    `- 입구: ${entrances}\n- 데이터: ${data}\n- 의존성: ${dependencies}`,
  );
}

function featureMap(entry: string, work = "first-work"): string {
  return `# 화면

## 가는 길

주소로 연다.

## CLI로 조작

npm run app -- open /

## 알려진 함정

없음

## 관련 코드

- \`${entry}\`

## 실행으로 확인한 기준

없음

## 바꾼 작업

- ${work}
`;
}

// 할 일 화면(/)과 설정 화면(/settings)이 버튼 컴포넌트를 함께 쓰는 제품이다. 두 화면에 기능 지도가 있다.
function writeProduct(): void {
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
  );
  write(
    "src/app/page.tsx",
    `import { Button } from "@/components/button";\nexport default function Home() { return <Button />; }\n`,
  );
  write(
    "src/app/settings/page.tsx",
    `import { Button } from "@/components/button";\nexport default function Settings() { return <Button />; }\n`,
  );
  write(
    "src/components/button.tsx",
    "export function Button() { return 1; }\n",
  );
  write("src/legacy/main.ts", "export const legacy = 1;\n");
  write("docs/features/index.md", featureMap("src/app/page.tsx"));
  write("docs/features/settings.md", featureMap("src/app/settings/page.tsx"));
  write(
    "package.json",
    `${JSON.stringify({ name: "shop", dependencies: { react: "^19.0.0" } }, null, 2)}\n`,
  );
  writeConventions(project);
}

function events(): { type: string; [key: string]: unknown }[] {
  const file = join(project, ".b58", "work", WORK, "events.jsonl");
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

// 제품을 커밋하고 요구사항을 승인받아 다음 단계로 넘어간다.
function approveRequirements(requirements: string) {
  writeProduct();
  git("init", "-q");
  commitAll("처음");
  requestApproval(project, WORK, "로그인", requirements, null);
  approveCurrent(project, WORK, "prompt-requirements");
  return b58(project, "report");
}

function problemsOf(json: { checks: never[] }, id: string): string[] {
  const output = (checkOf(json, id).output ?? {}) as {
    problems?: (string | { message: string })[];
  };
  return (output.problems ?? []).map((problem) =>
    typeof problem === "string" ? problem : problem.message,
  );
}

const SHARED_DESIGN = `# 로그인 설계

## 함께 쓰는 코드

- 영향받는 입구: index, settings
- 바뀌는 모양: Button 컴포넌트가 label prop을 받는다.

## 컨벤션과 다른 점

없음
`;

const SHARED_CONTRACT = `# 로그인 계약

## CT1

- 경계: src/components/button.tsx
- 출처: FR1
- 모양:

  \`\`\`ts
  type ButtonProps = { label: string };
  \`\`\`

- 오류: label이 빈 문자열이면 버튼을 그리지 않는다.
`;

const FULL_DECLARATION = declare(
  "바꿈 index, 바꿈 settings, 새 화면 /orders/new, 새 API /api/orders",
  "주문 저장 키",
  "zod",
);

const FULL_DESIGN = `# 로그인 설계

## 새 입구

- 새 화면 /orders/new: \`src/app/orders/new/page.tsx\`. 컨벤션: CV2
- 새 API /api/orders: \`src/app/api/orders/route.ts\`. 컨벤션: 없음

### UI1

- 화면 이름: 주문 만들기
- 시안: 없음
- 출처: FR1

| 요소      | 표시 내용 | 표시 조건 | 사용자 행위 | 행위의 결과 |
| --------- | --------- | --------- | ----------- | ----------- |
| 저장 버튼 | 저장      | 언제나    | 누른다      | FR1         |

- 빈 상태: 입력 칸만 보인다
- 오류 상태: 저장에 실패하면 "다시 시도해 주세요"를 보인다

## 데이터

- 옮기는 방법: 없음. 새 저장 키라서 옮길 데이터가 없다.

### DT1

- 대상: 주문
- 출처: FR1

| 항목 | 형식 | 필수 | 허용 범위      | 기본값 | 중복 허용 |
| ---- | ---- | ---- | -------------- | ------ | --------- |
| 수량 | 정수 | 예   | 1 이상 99 이하 | 1      | 예        |

- 예시: 수량 0은 거부, 1은 저장, 99는 저장, 100은 거부

## 의존성

### DC1

- 출처: FR1
- 선택지: zod, 직접 쓴 검사 함수
- 고른 것: zod
- 이유: 요청과 응답의 모양을 한 곳에서 정한다. 직접 쓴 함수는 타입과 검사가 따로 논다.

## 함께 쓰는 코드

- 영향받는 입구: index, settings
- 바뀌는 모양: Button 컴포넌트가 label prop을 받는다.

## 컨벤션과 다른 점

없음
`;

const FULL_CONTRACT = `${SHARED_CONTRACT}
## CT2

- 경계: POST /api/orders
- 출처: FR1
- 모양: { quantity: number }를 받고 { orderId: string }을 돌려준다.
- 오류: quantity가 1 미만이면 400을 돌려준다.
`;

test("바뀌는 곳이 모두 없음이면 설계의 조건에 걸리지 않는다", () => {
  writeSpec(project, WORK, SMALL_REQUIREMENTS, null);
  const { problems, declared } = checkSpec(project, WORK, true);

  expect(problems).toEqual([]);
  expect(declared?.entrances).toEqual([]);
  expect(designConditions(declared)).toEqual([]);
});

test("기존 입구 하나만 바꾸면 설계의 조건에 걸리지 않는다", () => {
  writeSpec(project, WORK, declare("바꿈 settings"), null);

  expect(designConditions(checkSpec(project, WORK, true).declared)).toEqual([]);
});

test("새 입구, 데이터, 의존성, 기존 입구 둘은 각각 조건 1, 2, 3, 4다", () => {
  const conditions = (requirements: string) => {
    writeSpec(project, WORK, requirements, null);
    const { problems, declared } = checkSpec(project, WORK, true);
    expect(problems).toEqual([]);
    return designConditions(declared).map((item) => item.id);
  };

  expect(conditions(declare("새 화면 /orders/new"))).toEqual([1]);
  expect(conditions(declare("바꿈 index", "주문 테이블의 수량 칸"))).toEqual([
    2,
  ]);
  expect(conditions(declare("바꿈 index", "없음", "zod"))).toEqual([3]);
  expect(conditions(declare("바꿈 index, 바꿈 src/legacy/main.ts"))).toEqual([
    4,
  ]);
  expect(conditions(FULL_DECLARATION)).toEqual([1, 2, 3, 4]);
});

test("설계 단계가 있는 작업은 바뀌는 곳이 없으면 형식 검사가 실패한다", () => {
  writeSpec(
    project,
    WORK,
    SMALL_REQUIREMENTS.replace(`## 바뀌는 곳\n\n${NO_CHANGES}\n\n`, ""),
    null,
  );

  expect(checkSpec(project, WORK, true).problems).toMatchObject([
    {
      rule: "섹션",
      message: expect.stringContaining('"## 바뀌는 곳" 섹션이 없다'),
    },
  ]);
  expect(checkSpec(project, WORK, false).problems).toEqual([]);
});

test("바뀌는 곳의 형식이 틀리면 줄 번호와 함께 알린다", () => {
  const messages = (requirements: string) => {
    writeSpec(project, WORK, requirements, null);
    return checkSpec(project, WORK, true).problems.map(
      (problem) => `${problem.rule} ${problem.message}`,
    );
  };

  expect(messages(declare("settings 화면"))).toEqual([
    expect.stringContaining(
      '바뀌는 곳 "입구"의 항목을 읽지 못했다: "settings 화면"',
    ),
  ]);
  expect(messages(declare("새 화면 orders"))).toEqual([
    expect.stringContaining('"/"로 시작하는 주소로 쓴다'),
  ]);
  expect(messages(declare("새 대화상자 Delete_Confirm"))).toEqual([
    expect.stringContaining("새 대화상자의 이름은"),
  ]);
  expect(messages(declare("바꿈 index, 바꿈 index"))).toEqual([
    expect.stringContaining('같은 항목이 두 번 나온다: "바꿈 index"'),
  ]);
  expect(messages(SMALL_REQUIREMENTS.replace("- 데이터: 없음\n", ""))).toEqual([
    expect.stringContaining('"- 데이터:" 줄이 없거나'),
  ]);
  expect(
    messages(
      SMALL_REQUIREMENTS.replace(
        "- 의존성: 없음",
        "- 의존성: 없음\n- 메모: 없음",
      ),
    ),
  ).toEqual([expect.stringContaining("세 줄만 쓴다")]);
  expect(
    messages(
      SMALL_REQUIREMENTS.replace("- 입구: 없음", "- 입구:\n  - 바꿈 index"),
    ),
  ).toEqual([
    expect.stringContaining('"- 입구:" 줄이 없거나 같은 줄에 값이 없다'),
    expect.stringContaining("세 줄만 쓴다"),
  ]);
});

test("바뀌는 곳의 기존 입구는 지도나 파일이 있어야 하고 지도가 있으면 지도 이름으로 쓴다", () => {
  writeProduct();
  b58(project, "start", WORK, "--title", "로그인");
  const messages = (entrances: string) => {
    writeSpec(project, WORK, declare(entrances), null);
    return problemsOf(b58(project, "report").json, "spec-format");
  };

  expect(messages("바꿈 index, 바꿈 src/legacy/main.ts")).toEqual([]);
  expect(messages("바꿈 orders")).toEqual([
    expect.stringContaining("기능 지도가 없다: docs/features/orders.md"),
  ]);
  expect(messages("바꿈 src/missing.ts")).toEqual([
    expect.stringContaining("입구 파일이 없다: src/missing.ts"),
  ]);
  expect(messages("바꿈 src/app/settings/page.tsx")).toEqual([
    expect.stringContaining(
      '기능 지도 settings의 입구 파일이다. "바꿈 settings"로 쓴다',
    ),
  ]);
  expect(messages("새 화면 /settings")).toEqual([
    expect.stringContaining(
      "이미 기능 지도가 있는 입구다: docs/features/settings.md",
    ),
  ]);
});

test("주소는 기능 지도의 파일 이름 규칙으로 바꾼다", () => {
  expect(mapNameOf("/")).toBe("index");
  expect(mapNameOf("/settings")).toBe("settings");
  expect(mapNameOf("/orders/[id]")).toBe("orders-id");
  expect(mapNameOf("/api/orders")).toBe("api-orders");
});

test("조건에 걸리지 않으면 엔진이 설계 단계를 건너뛰고 이유를 상태에 남긴다", () => {
  const requested = requestApproval(
    project,
    WORK,
    "로그인",
    SMALL_REQUIREMENTS,
    null,
  );
  expect(requested.json.review.design).toMatchObject({
    required: false,
    conditions: [],
    contract: false,
  });
  approveCurrent(project, WORK, "prompt-1");

  const passed = b58(project, "report");

  expect(passed.json.nextStage).toBe("10-develop");
  expect(passed.json.skipped).toEqual({
    stage: "08-design",
    reason: expect.stringContaining("설계의 네 조건에 걸리지 않았다"),
  });
  expect(passed.json.next).toContain("엔진이 설계 단계를 건너뛰었다");
  expect(events().map((event) => event.type)).toEqual([
    "work-started",
    "stage-reported",
    "approval-requested",
    "stage-approved",
    "stage-reported",
    "stage-skipped",
  ]);
  const [state] = b58(project, "status").json.works;
  expect(state.stages.map((stage: { status: string }) => stage.status)).toEqual(
    ["completed", "skipped", "active", "pending", "pending"],
  );
  expect(state.skipped).toEqual([
    {
      stage: "08-design",
      at: expect.any(String),
      reason: passed.json.skipped.reason,
    },
  ]);
  expect(state.project).toBeUndefined();
});

test("조건에 걸리면 승인 요청에 이유가 나오고 승인 뒤에 설계 단계로 간다", () => {
  const requested = requestApproval(
    project,
    WORK,
    "로그인",
    declare("새 API /api/sessions"),
    null,
  );

  expect(requested.json.review.design).toEqual({
    required: true,
    conditions: [{ id: 1, reason: "새 입구가 있다: 새 API /api/sessions." }],
    contract: true,
    reason: "조건 1에 걸려서 설계 단계를 거친다.",
    declared: {
      entrances: "새 API /api/sessions",
      data: "없음",
      dependencies: "없음",
    },
    documents: { design: DESIGN, contract: CONTRACT },
    deviations: [],
  });
  approveCurrent(project, WORK, "prompt-1");
  const passed = b58(project, "report");
  const directive = b58(project, "next").json;

  expect(passed.json.nextStage).toBe("08-design");
  expect(directive.stage).toEqual({ id: "08-design", title: "설계" });
  expect(directive.instruction).toContain("설계 문서의 틀");
  expect(directive.checks.map((check: { id: string }) => check.id)).toEqual([
    "spec-format",
    "conventions",
    "design-format",
    "approval",
  ]);
  expect(directive.design).toMatchObject({ required: true, contract: true });
  expect(directive.approval.status).toBe("approved");
});

test("설계 문서가 없으면 설계 단계가 끝나지 않고, 문서를 쓰면 설계 단계 지시문대로 승인을 요청한다", () => {
  approveRequirements(declare("바꿈 index, 바꿈 settings"));

  const missing = b58(project, "report");
  write(DESIGN, SHARED_DESIGN);
  write(CONTRACT, SHARED_CONTRACT);
  const requested = b58(project, "report");
  approveCurrent(project, WORK, "prompt-design");
  const passed = b58(project, "report");

  expect(missing.json.passed).toBe(false);
  expect(problemsOf(missing.json, "design-format")).toEqual([
    expect.stringContaining("계약 문서가 없다"),
    expect.stringContaining(
      "설계 문서가 없다. 걸린 조건: 기존 입구 2개를 바꾼다: index, settings.",
    ),
  ]);
  expect(requested.json.waitingFor).toBe("approval");
  expect(requested.json.next).toContain("설계 단계 지시문");
  expect(requested.json.review.design).toMatchObject({
    required: true,
    conditions: [{ id: 4 }],
    deviations: [],
  });
  expect(requested.json.review.changes.unlisted).toBe(true);
  expect(requested.json.review.changes.documents).toEqual([DESIGN, CONTRACT]);
  expect(passed.json.nextStage).toBe("10-develop");
});

test("네 조건에 모두 걸린 설계 문서와 계약 문서는 형식 검사를 통과한다", () => {
  approveRequirements(FULL_DECLARATION);
  write(DESIGN, FULL_DESIGN);
  write(CONTRACT, FULL_CONTRACT);

  const { json } = b58(project, "report");

  expect(checkOf(json, "design-format").passed).toBe(true);
  expect(json.waitingFor).toBe("approval");
});

test("설계 문서의 섹션, 블록, 출처, 새 입구의 줄, 결정 블록을 검사한다", () => {
  approveRequirements(FULL_DECLARATION);
  write(CONTRACT, FULL_CONTRACT);
  const messages = (design: string) => {
    write(DESIGN, design);
    return problemsOf(b58(project, "report").json, "design-format");
  };

  expect(messages(FULL_DESIGN.replace("## 데이터", "## 데이터 모양"))).toEqual(
    expect.arrayContaining([
      expect.stringContaining('정해진 섹션이 아니다: "## 데이터 모양"'),
      expect.stringContaining(
        '"## 데이터" 섹션이 없다. 모양이 바뀌는 데이터가 있다: 주문 저장 키.',
      ),
    ]),
  );
  expect(messages(FULL_DESIGN.replace("- 시안: 없음\n", ""))).toEqual([
    expect.stringContaining('UI1에 "시안" 칸이 없거나 비어 있다'),
  ]);
  expect(
    messages(
      FULL_DESIGN.replace(
        "- 대상: 주문\n- 출처: FR1",
        "- 대상: 주문\n- 출처: FR9",
      ),
    ),
  ).toEqual([
    expect.stringContaining(
      "DT1의 출처 FR9가 요구사항 문서와 스토리 문서에 없다",
    ),
  ]);
  expect(
    messages(
      FULL_DESIGN.replace(
        "- 새 API /api/orders: `src/app/api/orders/route.ts`. 컨벤션: 없음\n",
        "",
      ),
    ),
  ).toEqual([
    expect.stringContaining(
      "새 API /api/orders가 어느 파일에 생기는지 쓰지 않았다",
    ),
  ]);
  expect(messages(FULL_DESIGN.replace("컨벤션: CV2", "컨벤션: CV7"))).toEqual([
    expect.stringContaining("CV7가 docs/conventions.md에 없다"),
  ]);
  expect(
    messages(
      FULL_DESIGN.replace("- 고른 것: zod", "- 고른 것: 직접 쓴 검사 함수"),
    ),
  ).toEqual([expect.stringContaining("새 의존성 zod을 고른 결정 블록이 없다")]);
  expect(
    messages(
      FULL_DESIGN.replace(
        "- 예시: 수량 0은 거부, 1은 저장, 99는 저장, 100은 거부\n",
        "",
      ),
    ),
  ).toEqual([expect.stringContaining("DT1에 수치가 있다")]);
  expect(
    messages(
      FULL_DESIGN.replace(
        "## 컨벤션과 다른 점\n\n없음\n",
        "## 컨벤션과 다른 점\n\n- 폼 상태를 useReducer로 둔다.\n",
      ),
    ),
  ).toEqual([expect.stringContaining('같은 줄에 "이유:"를 쓴다')]);
});

test("걸리지 않은 조건의 섹션과 필요 없는 계약 문서는 문제다", () => {
  approveRequirements(declare("새 화면 /orders/new"));
  write(CONTRACT, SHARED_CONTRACT);
  write(
    DESIGN,
    FULL_DESIGN.replace(
      "- 새 API /api/orders: `src/app/api/orders/route.ts`. 컨벤션: 없음\n",
      "",
    ),
  );

  const problems = problemsOf(b58(project, "report").json, "design-format");

  expect(problems).toEqual([
    expect.stringContaining("이 작업은 계약 문서를 쓰지 않는다"),
    expect.stringContaining(
      '조건 2에 걸리지 않았다. "## 데이터" 섹션을 지운다',
    ),
    expect.stringContaining(
      '조건 3에 걸리지 않았다. "## 의존성" 섹션을 지운다',
    ),
    expect.stringContaining(
      '조건 4에 걸리지 않았다. "## 함께 쓰는 코드" 섹션을 지운다',
    ),
  ]);
});

test("새 API의 주소를 쓴 계약 블록이 없으면 계약 문서가 문제다", () => {
  approveRequirements(FULL_DECLARATION);
  write(DESIGN, FULL_DESIGN);
  write(CONTRACT, SHARED_CONTRACT.replace("- 오류:", "- 출처: FR1\n- 오류:"));

  expect(problemsOf(b58(project, "report").json, "design-format")).toEqual([
    expect.stringContaining("새 API /api/orders의 계약 블록이 없다"),
  ]);
});

test("개발 뒤에 선언하지 않은 입구에 닿는 파일을 바꾸면 대조 검사가 실패한다", () => {
  approveRequirements(declare("바꿈 index"));
  write(
    "src/components/button.tsx",
    "export function Button() { return 2; }\n",
  );

  const { json } = b58(project, "report");

  expect(problemsOf(json, "declared-changes")).toEqual([
    expect.stringContaining(
      '기능 지도 settings의 입구에서 닿는 파일을 바꿨는데 "입구"에 "바꿈 settings"이 없다. 바꾼 파일: src/components/button.tsx.',
    ),
  ]);
});

test("개발 뒤에 선언하지 않은 새 화면 파일이 생기면 대조 검사가 실패한다", () => {
  approveRequirements(declare("바꿈 index"));
  write(
    "src/app/(shop)/orders/page.tsx",
    "export default function Orders() {}\n",
  );

  expect(problemsOf(b58(project, "report").json, "declared-changes")).toEqual([
    expect.stringContaining(
      '새 화면 파일이 생겼는데 "입구"에 없다: src/app/(shop)/orders/page.tsx. "입구"에 "새 화면 /orders"를 더하고',
    ),
  ]);
});

test("개발 뒤에 dependencies에 새 패키지가 생기면 대조 검사가 실패하고 devDependencies는 보지 않는다", () => {
  approveRequirements(declare("바꿈 index"));
  write(
    "package.json",
    JSON.stringify({
      name: "shop",
      dependencies: { react: "^19.0.0", zod: "^4.0.0" },
      devDependencies: { playwright: "^1.65.0" },
    }),
  );

  expect(problemsOf(b58(project, "report").json, "declared-changes")).toEqual([
    expect.stringContaining(
      'package.json의 dependencies에 새 패키지가 있는데 "의존성"에 없다: zod.',
    ),
  ]);
});

test("개발 뒤에 스키마 파일이 바뀌었는데 데이터가 없음이면 대조 검사가 실패한다", () => {
  approveRequirements(declare("바꿈 index"));
  write("prisma/schema.prisma", "model Order { id Int @id }\n");

  expect(problemsOf(b58(project, "report").json, "declared-changes")).toEqual([
    expect.stringContaining(
      '데이터의 모양을 정하는 파일이 바뀌었는데 "데이터"가 없음이다: prisma/schema.prisma.',
    ),
  ]);
});

test("선언한 입구 안의 파일만 바꾸면 대조 검사가 통과한다", () => {
  approveRequirements(declare("바꿈 index"));
  write("src/app/page.tsx", "export default function Home() { return 2; }\n");

  expect(
    checkOf(b58(project, "report").json, "declared-changes"),
  ).toMatchObject({
    passed: true,
  });
});

test("고친 선언이 설계의 조건에 걸리면 엔진이 설계 단계를 다시 열고 설계 승인 뒤에 개발을 끝낸다", () => {
  approveRequirements(declare("바꿈 index"));
  write(
    "src/components/button.tsx",
    "export function Button() { return 2; }\n",
  );
  write("tests/session.test.ts", 'test("FR1 세션을 만든다", () => {});\n');
  const failed = b58(project, "report");
  expect(checkOf(failed.json, "declared-changes").passed).toBe(false);

  writeSpec(project, WORK, declare("바꿈 index, 바꿈 settings"), null);
  const reopened = b58(project, "report");
  const directive = b58(project, "next").json;
  write(DESIGN, SHARED_DESIGN);
  write(CONTRACT, SHARED_CONTRACT);
  const requested = b58(project, "report");
  approveCurrent(project, WORK, "prompt-design");
  const designed = b58(project, "report");
  const developed = b58(project, "report");

  expect(reopened.json.passed).toBe(false);
  expect(reopened.json.nextStage).toBe("08-design");
  expect(reopened.json.progress).toBe("설계 (2/5)");
  expect(reopened.json.reopened).toMatchObject({
    stage: "08-design",
    conditions: [{ id: 4 }],
  });
  expect(reopened.json.next).toContain("엔진이 설계 단계를 다시 열었다");
  expect(
    events().find((event) => event.type === "stage-reopened"),
  ).toMatchObject({
    type: "stage-reopened",
    stage: "10-develop",
    target: "08-design",
    conditions: [4],
  });
  expect(directive.stage.id).toBe("08-design");
  expect(directive.design).toMatchObject({ required: true, contract: true });
  expect(requested.json.waitingFor).toBe("approval");
  expect(designed.json.nextStage).toBe("10-develop");
  expect(designed.json.progress).toBe("개발 (3/5)");
  expect(checkOf(developed.json, "declared-changes").passed).toBe(true);
  expect(developed.json.nextStage).toBe("11-verify");
  const [state] = b58(project, "status").json.works;
  expect(state.reopened).toEqual([
    {
      stage: "08-design",
      from: "10-develop",
      at: expect.any(String),
      reason: expect.stringContaining("설계 문서가 없다"),
      conditions: [4],
    },
  ]);
});

test("고친 선언이 조건에 걸리지 않으면 개발 단계에서 승인만 다시 받는다", () => {
  approveRequirements(declare("바꿈 index"));
  write(
    "src/app/settings/page.tsx",
    "export default function Settings() { return 2; }\n",
  );
  b58(project, "report");

  writeSpec(project, WORK, declare("바꿈 settings"), null);
  const { json } = b58(project, "report");

  expect(json.waitingFor).toBe("approval");
  expect(json.reopened).toBeUndefined();
  expect(json.review.changes.declared).toEqual({
    before: { entrances: "바꿈 index", data: "없음", dependencies: "없음" },
    after: { entrances: "바꿈 settings", data: "없음", dependencies: "없음" },
  });
});

const SCREEN_DESIGN = `# 로그인 설계

## 새 입구

- 새 화면 /orders: \`src/app/orders/page.tsx\`. 컨벤션: CV2

### UI1

- 화면 이름: 주문 목록
- 시안: 없음
- 출처: FR1

| 요소      | 표시 내용 | 표시 조건 | 사용자 행위 | 행위의 결과 |
| --------- | --------- | --------- | ----------- | ----------- |
| 주문 버튼 | 주문      | 언제나    | 누른다      | FR1         |

- 빈 상태: 주문이 없으면 "주문이 없어요"를 보인다
- 오류 상태: 불러오기에 실패하면 "다시 시도해 주세요"를 보인다

## 컨벤션과 다른 점

없음
`;

const ORDERS_PAGE = `import { Button } from "@/components/button";\nexport default function Orders() { return <Button />; }\n`;

test("새 화면을 선언한 작업은 기능 지도 단계에서 그 화면의 지도를 쓴 뒤에도 끝까지 지난다", () => {
  const approved = approveRequirements(declare("새 화면 /orders"));
  write(DESIGN, SCREEN_DESIGN);
  const requested = b58(project, "report");
  approveCurrent(project, WORK, "prompt-design");
  const designed = b58(project, "report");
  write("src/app/orders/page.tsx", ORDERS_PAGE);
  write("tests/session.test.ts", 'test("FR1 세션을 만든다", () => {});\n');
  const developed = b58(project, "report");
  const verified = b58(project, "report");
  write("docs/features/orders.md", featureMap("src/app/orders/page.tsx", WORK));
  const done = b58(project, "report");

  expect(approved.json.nextStage).toBe("08-design");
  expect(requested.json.waitingFor).toBe("approval");
  expect(designed.json.nextStage).toBe("10-develop");
  expect(checkOf(developed.json, "declared-changes").passed).toBe(true);
  expect(developed.json.nextStage).toBe("11-verify");
  expect(verified.json.nextStage).toBe("12-features");
  expect(problemsOf(done.json, "spec-format")).toEqual([]);
  expect(problemsOf(done.json, "design-format")).toEqual([]);
  expect(done.json.passed).toBe(true);
  expect(done.json.nextStage).toBeNull();
  expect(done.json.summary.design).toEqual({
    status: "completed",
    skipped: null,
    reopened: [],
  });
  expect(done.json.summary.featureMaps).toEqual(["docs/features/orders.md"]);
});

test("이 작업이 만든 지도는 선언한 새 입구로 치고, 선언하지 않은 입구의 지도는 새 입구로 쓰게 한다", () => {
  approveRequirements(declare("새 화면 /orders"));
  write(DESIGN, SCREEN_DESIGN);
  b58(project, "report");
  approveCurrent(project, WORK, "prompt-design");
  b58(project, "report");
  write("src/app/orders/page.tsx", ORDERS_PAGE);
  write("docs/features/orders.md", featureMap("src/app/orders/page.tsx", WORK));
  const declared = b58(project, "report");
  write("src/components/dialog.tsx", "export function Dialog() {}\n");
  write(
    "docs/features/index-dialog.md",
    featureMap("src/components/dialog.tsx", WORK),
  );
  const undeclared = b58(project, "report");

  expect(problemsOf(declared.json, "spec-format")).toEqual([]);
  expect(checkOf(declared.json, "declared-changes").passed).toBe(true);
  expect(problemsOf(undeclared.json, "declared-changes")).toEqual([
    expect.stringContaining(
      '이 작업이 만든 기능 지도 index-dialog의 입구가 "입구"에 없다. 바꾼 파일: src/components/dialog.tsx.',
    ),
  ]);
});

test("작업을 시작할 때 있던 지도는 이 작업 ID를 바꾼 작업에 더해도 새 입구로 쓸 수 없다", () => {
  approveRequirements(declare("바꿈 settings"));
  write(
    "docs/features/settings.md",
    featureMap("src/app/settings/page.tsx", `first-work\n- ${WORK}`),
  );
  writeSpec(project, WORK, declare("새 화면 /settings"), null);

  expect(problemsOf(b58(project, "report").json, "spec-format")).toEqual([
    expect.stringContaining(
      "이미 기능 지도가 있는 입구다: docs/features/settings.md",
    ),
  ]);
});

test("작업을 시작할 때 있던 지도가 없는 입구를 경로로 선언하면, 이 작업이 그 입구의 지도를 만든 뒤에도 선언이 통과한다", () => {
  approveRequirements(declare("바꿈 src/legacy/main.ts"));
  write("src/legacy/main.ts", "export const legacy = 2;\n");
  write("docs/features/legacy.md", featureMap("src/legacy/main.ts", WORK));

  const { json } = b58(project, "report");

  expect(problemsOf(json, "spec-format")).toEqual([]);
  expect(checkOf(json, "declared-changes").passed).toBe(true);
});

test("작업이 컨벤션 문서를 바꾸면 설계 문서의 컨벤션과 다른 점에 써야 한다", () => {
  approveRequirements(declare("바꿈 index"));
  writeConventions(
    project,
    CONVENTIONS.replace(
      "## 코드\n\n없음",
      "## 코드\n\n- CV3. 함수 컴포넌트만 쓴다. 근거: `src/app/page.tsx`",
    ),
  );

  const missing = b58(project, "report");
  write(DESIGN, "# 로그인 설계\n\n## 컨벤션과 다른 점\n\n없음\n");
  const empty = b58(project, "report");
  write(
    DESIGN,
    "# 로그인 설계\n\n## 컨벤션과 다른 점\n\n- CV3을 더한다. 이유: 클래스 컴포넌트가 하나도 없다.\n",
  );
  const written = b58(project, "report");

  expect(problemsOf(missing.json, "design-format")).toEqual([
    expect.stringContaining("이 작업이 docs/conventions.md을 바꿨다"),
  ]);
  expect(problemsOf(empty.json, "design-format")).toEqual([
    expect.stringContaining("이 작업이 docs/conventions.md을 바꿨다"),
  ]);
  expect(checkOf(written.json, "design-format").passed).toBe(true);
  expect(written.json.waitingFor).toBe("approval");
  expect(written.json.review.conventions).toEqual({
    path: "docs/conventions.md",
    status: "changed",
  });
  expect(written.json.review.design.deviations).toEqual([
    "CV3을 더한다. 이유: 클래스 컴포넌트가 하나도 없다.",
  ]);
});

test("제품 코드가 있는데 컨벤션 문서가 없으면 첫 작업의 요구사항 단계에서 쓰게 한다", () => {
  writeProduct();
  rmSync(join(project, "docs", "conventions.md"));
  b58(project, "start", WORK, "--title", "로그인");
  const directive = b58(project, "next").json;
  writeSpec(project, WORK, SMALL_REQUIREMENTS, null);

  const missing = b58(project, "report");
  writeConventions(project);
  const written = b58(project, "report");

  expect(directive.conventions).toMatchObject({
    path: "docs/conventions.md",
    exists: false,
    needed: true,
    empty: false,
  });
  expect(directive.conventions.facts.packageJson).toMatchObject({
    name: "shop",
    dependencies: { react: "^19.0.0" },
  });
  expect(directive.design.maps).toEqual([
    { name: "index", entries: ["src/app/page.tsx"] },
    { name: "settings", entries: ["src/app/settings/page.tsx"] },
  ]);
  expect(missing.json.waitingFor).toBeNull();
  expect(checkOf(missing.json, "conventions").output?.reason).toBe(
    "제품 코드가 있는데 컨벤션 문서가 없다.",
  );
  expect(written.json.waitingFor).toBe("approval");
  expect(written.json.review.conventions.status).toBe("new");
  expect(written.json.review.documents).toContain("docs/conventions.md");
});

test("빈 프로젝트로 시작한 작업은 컨벤션 문서 없이 지나간다", () => {
  const { json } = requestApproval(
    project,
    WORK,
    "로그인",
    SMALL_REQUIREMENTS,
    null,
  );
  const directive = b58(project, "next").json;

  expect(checkOf(json, "conventions")).toMatchObject({ passed: true });
  expect(directive.conventions).toEqual({
    path: "docs/conventions.md",
    exists: false,
    needed: false,
    empty: true,
    facts: null,
  });
});

test("컨벤션 문서는 정해진 구역, 줄 형식, 있는 근거 파일을 지켜야 한다", () => {
  writeProduct();
  const messages = (text: string) => {
    writeConventions(project, text);
    return (readConventions(project)?.problems ?? []).map(
      (problem) => problem.message,
    );
  };

  expect(messages(CONVENTIONS)).toEqual([]);
  expect(messages(CONVENTIONS.replace("## 테스트\n\n없음\n", ""))).toEqual([
    expect.stringContaining('"## 테스트" 구역이 없다'),
  ]);
  expect(
    messages(CONVENTIONS.replace("`tsconfig.json`", "`tsconfig.base.json`")),
  ).toEqual([
    "CV1의 근거 파일이 없다: tsconfig.base.json. 프로젝트 안에 있는 파일이나 폴더의 경로로 고친다.",
  ]);
  expect(messages(CONVENTIONS.replace(" 근거: `tsconfig.json`", ""))).toEqual([
    expect.stringContaining("CV1에 근거가 없다"),
  ]);
  expect(messages(CONVENTIONS.replace("`tsconfig.json`", "답"))).toEqual([]);
  expect(messages(CONVENTIONS.replace("- CV1.", "- TypeScript."))).toEqual([
    expect.stringContaining('"- CV1. <정한 것>. 근거: `<파일 경로>`" 형식'),
  ]);
  expect(messages(CONVENTIONS.replace("CV2.", "CV1."))).toEqual([
    expect.stringContaining("같은 ID가 두 번 나온다: CV1"),
  ]);
  expect(messages(`${CONVENTIONS}\n## 배포\n\n없음\n`)).toEqual([
    expect.stringContaining('정해진 구역이 아니다: "## 배포"'),
  ]);
});

test("엔진은 컨벤션 문서에 쓸 사실을 설정 파일과 폴더에서 뽑는다", () => {
  const empty = makeEmptyProject();
  const put = (path: string, content: string) => {
    mkdirSync(join(empty, path, ".."), { recursive: true });
    writeFileSync(join(empty, path), content);
  };
  put(
    "package.json",
    JSON.stringify({
      name: "shop",
      type: "module",
      scripts: { test: "vitest run" },
      dependencies: { react: "^19.0.0" },
      devDependencies: { typescript: "^5.9.0" },
    }),
  );
  put("bun.lock", "");
  put(
    "tsconfig.json",
    '{\n  // 엄격 모드\n  "compilerOptions": {\n    "strict": true,\n    "jsx": "preserve",\n    "module": "esnext",\n    "moduleResolution": "bundler",\n    "paths": { "@/*": ["./src/*"] },\n  },\n}\n',
  );
  put("eslint.config.mjs", "export default [];\n");
  put(".prettierrc.json", "{}\n");
  put("src/app/page.tsx", "export default function Home() {}\n");
  put("src/lib/time.ts", "export const now = 1;\n");
  put("src/lib/time.test.ts", "test('a', () => {});\n");
  put("tests/e2e.test.ts", "test('b', () => {});\n");

  try {
    const facts = conventionFacts(empty);

    expect(hasProductCode(empty)).toBe(true);
    expect(facts.packageJson).toEqual({
      path: "package.json",
      name: "shop",
      type: "module",
      packageManager: "bun",
      scripts: { test: "vitest run" },
      dependencies: { react: "^19.0.0" },
      devDependencies: { typescript: "^5.9.0" },
    });
    expect(facts.tsconfig).toEqual({
      path: "tsconfig.json",
      extends: null,
      strict: true,
      jsx: "preserve",
      module: "esnext",
      moduleResolution: "bundler",
      target: null,
      paths: ["@/*"],
    });
    expect(facts.lint).toEqual(["eslint.config.mjs"]);
    expect(facts.format).toEqual([".prettierrc.json"]);
    expect(facts.folders).toEqual([
      { path: "src", files: 2 },
      { path: "src/app", files: 1 },
      { path: "src/lib", files: 1 },
    ]);
    expect(facts.tests).toMatchObject({
      files: 2,
      folders: ["tests"],
      beside: 1,
      suffixes: { ".test.": 2, ".spec.": 0 },
    });
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test("제품 코드는 테스트, 설정, 점 폴더, docs를 빼고 센다", () => {
  const empty = makeEmptyProject();
  const put = (path: string) => {
    mkdirSync(join(empty, path, ".."), { recursive: true });
    writeFileSync(join(empty, path), "x\n");
  };
  try {
    put(".fake/lint.mjs");
    put("tests/a.test.ts");
    put("vite.config.ts");
    put("docs/example.ts");
    expect(hasProductCode(empty)).toBe(false);
    put("main.py");
    expect(hasProductCode(empty)).toBe(true);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test("설계 단계가 없던 엔진으로 시작한 작업은 바뀌는 곳 없이 이전 순서와 검사로 끝난다", () => {
  b58(project, "start", WORK, "--title", "로그인");
  const file = join(project, ".b58", "work", WORK, "events.jsonl");
  const [first = "", ...rest] = readFileSync(file, "utf8").split("\n");
  const started = JSON.parse(first);
  started.stages = [
    "05-requirements",
    "10-develop",
    "11-verify",
    "12-features",
  ];
  delete started.project;
  writeFileSync(file, [JSON.stringify(started), ...rest].join("\n"));
  writeSpec(
    project,
    WORK,
    SMALL_REQUIREMENTS.replace(`## 바뀌는 곳\n\n${NO_CHANGES}\n\n`, ""),
    null,
  );

  const requested = b58(project, "report");
  approveCurrent(project, WORK, "prompt-old");
  const approved = b58(project, "report");
  const directive = b58(project, "next").json;
  write("tests/session.test.ts", 'test("FR1 세션을 만든다", () => {});\n');
  const developed = b58(project, "report");
  const verified = b58(project, "report");
  const done = b58(project, "report");

  expect(
    requested.json.checks.map((check: { id: string }) => check.id),
  ).toEqual(["spec-format", "approval"]);
  expect(requested.json.review.design).toBeNull();
  expect(requested.json.review.conventions).toBeNull();
  expect(approved.json.nextStage).toBe("10-develop");
  expect(approved.json.skipped).toBeUndefined();
  expect(directive.checks.map((check: { id: string }) => check.id)).toEqual([
    "spec-format",
    "approval",
    "comments",
    "lint",
    "typecheck",
    "test",
    "criteria-tests",
  ]);
  expect(directive.design).toBeUndefined();
  expect(directive.documents).toEqual({
    requirements: `docs/work/${WORK}/requirements.md`,
    stories: `docs/work/${WORK}/stories.md`,
  });
  expect(developed.json.nextStage).toBe("11-verify");
  expect(verified.json.nextStage).toBe("12-features");
  expect(done.json.nextStage).toBeNull();
  expect(done.json.summary.design).toBeNull();
  expect(events().map((event) => event.type)).not.toContain("stage-skipped");
});
