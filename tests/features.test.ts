import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadChecks, loadStages } from "../core/engine/definitions.ts";
import { checkFeatureMap } from "../core/engine/features.ts";
import { parseVerdict } from "../core/engine/hooks.ts";
import { importGraph } from "../core/engine/imports.ts";
import {
  approveCurrent,
  b58,
  checkOf,
  makeEmptyProject,
  requestApproval,
  verifierStops,
  writeConventions,
  writeSpec,
} from "./helpers.ts";

let project = "";

beforeEach(() => {
  project = makeEmptyProject();
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

function write(path: string, content: string): void {
  mkdirSync(join(project, path, ".."), { recursive: true });
  writeFileSync(join(project, path), content);
}

function git(...args: string[]): string {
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
  return result.stdout.trim();
}

function commitAll(message: string): void {
  git("add", ".");
  git("commit", "-q", "-m", message);
}

// Next.js 모양의 제품이다. 할 일 화면(/)과 설정 화면(/settings)이 버튼 컴포넌트를 함께 쓴다.
function writeProduct(): void {
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
  );
  write(
    "src/app/layout.tsx",
    `import "./globals.css";\nimport { Nav } from "@/components/nav";\nexport default function Layout() { return <Nav />; }\n`,
  );
  write("src/app/globals.css", "body { margin: 0; }\n");
  write("src/app/loading.tsx", "export default function Loading() {}\n");
  write("src/app/error.tsx", "export default function Failure() {}\n");
  write("src/app/not-found.tsx", "export default function Missing() {}\n");
  write("src/app/template.tsx", "export default function Template() {}\n");
  write(
    "src/app/page.tsx",
    `import { TodoList } from "@/components/todo-list";\nimport styles from "./page.module.css";\nexport default function Home() { return <TodoList className={styles.main} />; }\n`,
  );
  write("src/app/page.module.css", ".main { padding: 0; }\n");
  write(
    "src/app/settings/page.tsx",
    `import { Button } from "@/components/button";\nexport default function Settings() { return <Button />; }\n`,
  );
  write(
    "src/app/settings/layout.tsx",
    "export default function SettingsLayout() {}\n",
  );
  write("src/layout.tsx", "export default function Outside() {}\n");
  write("src/components/nav.tsx", "export function Nav() {}\n");
  write(
    "src/components/todo-list.tsx",
    `import type { Todo } from "@/lib/types";\nimport { Panel } from "./panel";\nimport { Button } from "./button";\nexport function TodoList(props: { items?: Todo[] }) { return <Panel><Button /></Panel>; }\n`,
  );
  write(
    "src/components/panel.tsx",
    `import { Card } from "./card";\nexport function Panel() { return <Card />; }\n`,
  );
  write(
    "src/components/card.tsx",
    `import { Badge } from "./badge";\nexport function Card() { return <Badge />; }\n`,
  );
  write("src/components/badge.tsx", "export function Badge() {}\n");
  write("src/components/button.tsx", "export function Button() {}\n");
  write("src/lib/types.ts", "export type Todo = { title: string };\n");
  write("scripts/seed.ts", "console.log('seed');\n");
}

// 판정 방법이 실행 확인인 기준을 count개 쓴 작음 크기의 요구사항 문서다.
function spec(title: string, count: number): string {
  const items = Array.from({ length: count }, (_, index) => {
    const n = index + 1;
    return [
      `- FR${n}. 사용자가 ${n}번 버튼을 누르면, 시스템은 "${n}번"을 표시한다. [요청]`,
      "  - Given 화면이 열려 있다",
      `  - When 사용자가 ${n}번 버튼을 누른다`,
      `  - Then 시스템은 "${n}번"을 표시한다`,
      "  - 판정 방법: 실행 확인",
    ].join("\n");
  }).join("\n");
  return `# ${title}

크기: 작음

## 목적

사용자는 버튼을 눌러 번호를 보려고 한다.

## 용어

없음

## 요구사항

### 기능 요구사항

${items}

### 비기능 요구사항

없음

## 범위 밖

- 버튼 색

## 바뀌는 곳

- 입구: 없음
- 데이터: 없음
- 의존성: 없음

## 결정

없음

## 가정

없음

## 미정

없음
`;
}

type MapOptions = {
  entries?: string[];
  criteria?: string[];
  works?: string[];
  drop?: string[];
  blank?: string[];
};

function featureMap({
  entries = ["src/app/page.tsx"],
  criteria = [],
  works = ["add-todo"],
  drop = [],
  blank = [],
}: MapOptions = {}): string {
  const sections: [string, string[]][] = [
    ["가는 길", ["주소 /를 연다."]],
    ["CLI로 조작", ["```sh", "bun run dev", "```"]],
    ["알려진 함정", ["없음"]],
    ["관련 코드", entries.map((entry) => `- \`${entry}\``)],
    [
      "실행으로 확인한 기준",
      criteria.length === 0 ? ["없음"] : criteria.map((line) => `- ${line}`),
    ],
    ["바꾼 작업", works.map((work) => `- ${work}`)],
  ];
  return [
    "# 할 일 목록",
    "",
    ...sections
      .filter(([title]) => !drop.includes(title))
      .flatMap(([title, body]) => [
        `## ${title}`,
        "",
        ...(blank.includes(title) ? [] : body),
        "",
      ]),
  ].join("\n");
}

function check(changed: string[] | null, verified: string[] = []) {
  return checkFeatureMap(
    project,
    "feature-map",
    "edit-todo",
    changed,
    verified,
  );
}

function reach(...entries: string[]): string[] {
  return [...importGraph(project)(entries)].sort();
}

test("새 단계 기능 지도는 검증 단계 뒤에 오고 형식, 승인, 기능 지도를 검사한다", () => {
  const stages = loadStages(loadChecks());

  expect(stages.map((stage) => stage.id)).toEqual([
    "05-requirements",
    "08-design",
    "10-develop",
    "11-verify",
    "12-features",
  ]);
  expect(stages.at(-1)?.checks).toEqual([
    "spec-format",
    "conventions",
    "design-format",
    "approval",
    "feature-map",
  ]);
});

test("import 그래프는 tsconfig의 별칭과 CSS import를 따라간다", () => {
  writeProduct();

  const reached = reach("src/app/page.tsx");

  expect(reached).toContain("src/components/todo-list.tsx");
  expect(reached).toContain("src/app/page.module.css");
  expect(reached).toContain("src/app/globals.css");
});

test("import 그래프는 두 겹 넘게 감싼 컴포넌트까지 따라간다", () => {
  writeProduct();

  const reached = reach("src/app/page.tsx");

  expect(reached).toContain("src/components/panel.tsx");
  expect(reached).toContain("src/components/card.tsx");
  expect(reached).toContain("src/components/badge.tsx");
});

test("import 그래프는 형만 가져오는 import도 따라간다", () => {
  writeProduct();

  expect(reach("src/app/page.tsx")).toContain("src/lib/types.ts");
});

test("import 그래프는 첫 줄이 #!인 실행 파일의 import도 따라간다", () => {
  write("src/lf.ts", '#!/usr/bin/env node\nimport { a } from "./a";\na();\n');
  write("src/crlf.ts", '#!/usr/bin/env node\r\nimport "./b";\r\n');
  write("src/bom.js", '\uFEFF#!/usr/bin/env node\nrequire("./c");\n');
  write("src/only.ts", "#!/usr/bin/env node");
  for (const name of ["a", "b", "c"]) {
    write(`src/${name}.ts`, `export const ${name} = () => 1;\n`);
  }

  expect(reach("src/lf.ts")).toEqual(["src/a.ts", "src/lf.ts"]);
  expect(reach("src/crlf.ts")).toEqual(["src/b.ts", "src/crlf.ts"]);
  expect(reach("src/bom.js")).toEqual(["src/bom.js", "src/c.ts"]);
  expect(reach("src/only.ts")).toEqual(["src/only.ts"]);
});

test("Next.js 화면은 같은 폴더부터 app 폴더까지의 layout, template, loading, error, not-found도 입구로 친다", () => {
  writeProduct();

  const settings = reach("src/app/settings/page.tsx");
  const home = reach("src/app/page.tsx");

  expect(settings).toEqual([
    "src/app/error.tsx",
    "src/app/globals.css",
    "src/app/layout.tsx",
    "src/app/loading.tsx",
    "src/app/not-found.tsx",
    "src/app/settings/layout.tsx",
    "src/app/settings/page.tsx",
    "src/app/template.tsx",
    "src/components/button.tsx",
    "src/components/nav.tsx",
  ]);
  expect(home).not.toContain("src/app/settings/layout.tsx");
  expect(home).not.toContain("src/layout.tsx");
  expect(reach("src/components/button.tsx")).toEqual([
    "src/components/button.tsx",
  ]);
});

test("import 그래프는 풀지 못한 import, node_modules, 읽지 못한 파일, 프로젝트 밖의 입구를 건너뛴다", () => {
  write(
    "node_modules/left-pad/package.json",
    JSON.stringify({ name: "left-pad", main: "index.js" }),
  );
  write("node_modules/left-pad/index.js", "module.exports = 1;\n");
  write(
    "src/main.tsx",
    `import "./missing";\nimport React from "react";\nimport pad from "left-pad";\nimport { broken } from "./broken";\nimport { ok } from "./ok";\n`,
  );
  write("src/broken.ts", "export const broken = (;\nimport { x } from");
  write("src/ok.ts", "export const ok = 1;\n");

  const reached = reach("src/main.tsx", "src/none.tsx", "../outside.ts");

  expect(reached).toEqual(["src/broken.ts", "src/main.tsx", "src/ok.ts"]);
});

test("feature-map 검사는 형식을 지킨 지도를 통과시키고 _로 시작하는 파일은 읽지 않는다", () => {
  writeProduct();
  write("docs/features/index.md", featureMap());
  write("docs/features/_template.md", "# 틀\n");

  const run = check(null);

  expect(run.passed).toBe(true);
  expect(run.maps).toEqual(["docs/features/index.md"]);
});

test("feature-map 검사는 빠진 구역, 빈 구역, 형식이 틀린 기준 줄을 알린다", () => {
  writeProduct();
  write("docs/features/index.md", featureMap({ drop: ["알려진 함정"] }));
  write(
    "docs/features/settings.md",
    featureMap({
      entries: ["src/app/settings/page.tsx"],
      blank: ["가는 길", "실행으로 확인한 기준"],
    }),
  );
  write(
    "docs/features/orders.md",
    featureMap({ criteria: ["FR1 주문을 저장한다"] }),
  );

  const run = check(null);

  expect(run.passed).toBe(false);
  expect(run.problems).toEqual([
    'docs/features/index.md에 "## 알려진 함정" 구역이 없다. 구역을 더하고 내용을 쓴다. 지도가 아닌 파일이면 이름을 _로 시작하게 바꾼다.',
    'docs/features/orders.md의 "실행으로 확인한 기준"에 형식이 맞지 않는 줄이 있다: "- FR1 주문을 저장한다". "- <작업 ID> <기준 ID>: <한 줄 요약>" 형식으로 쓴다.',
    'docs/features/settings.md의 "가는 길" 구역이 비어 있다. 내용을 쓴다.',
    'docs/features/settings.md의 "실행으로 확인한 기준" 구역이 비어 있다. 실행으로 확인한 기준이 없으면 "없음"을 쓴다.',
  ]);
});

test("feature-map 검사는 관련 코드의 파일이 없으면 실패한다", () => {
  writeProduct();
  write(
    "docs/features/index.md",
    featureMap({ entries: ["src/app/page.tsx", "src/app/gone/page.tsx"] }),
  );

  const run = check(null);

  expect(run.passed).toBe(false);
  expect(run.problems).toEqual([
    'docs/features/index.md의 "관련 코드"에 적은 파일이 없다: src/app/gone/page.tsx. 프로젝트 안의 입구 파일 경로로 고친다. 입구가 없어졌으면 지도를 지운다.',
  ]);
});

test("feature-map 검사는 실행으로 확인한 기준이 가리키는 작업과 기준이 있는지 본다", () => {
  writeProduct();
  writeSpec(project, "add-todo", spec("할 일 추가", 2), null);
  write(
    "docs/features/index.md",
    featureMap({ criteria: ["add-todo FR2: 할 일을 추가한다"] }),
  );

  expect(check(null).passed).toBe(true);

  write(
    "docs/features/index.md",
    featureMap({
      criteria: [
        "add-todo FR2: 할 일을 추가한다",
        "add-todo FR9: 없는 기준",
        "old-work FR1: 없는 작업",
      ],
    }),
  );
  const run = check(null);

  expect(run.passed).toBe(false);
  expect(run.problems).toEqual([
    'docs/features/index.md의 "실행으로 확인한 기준"이 가리키는 기준이 없다: add-todo FR9. docs/work/add-todo/의 문서에서 이 ID를 찾지 못했다. 기준 ID를 고친다.',
    'docs/features/index.md의 "실행으로 확인한 기준"이 가리키는 작업이 없다: old-work. docs/work/old-work/requirements.md가 없다. 작업 ID를 고친다.',
  ]);
});

test("feature-map 검사는 바뀐 파일에 닿는 지도 가운데 하나에만 이 작업 ID를 요구한다", () => {
  writeProduct();
  write("docs/features/index.md", featureMap());
  write(
    "docs/features/settings.md",
    featureMap({ entries: ["src/app/settings/page.tsx"] }),
  );

  const failed = check(["src/components/button.tsx"]);
  write(
    "docs/features/settings.md",
    featureMap({
      entries: ["src/app/settings/page.tsx"],
      works: ["add-todo", "edit-todo"],
    }),
  );
  const passed = check(["src/components/button.tsx"]);

  expect(failed.passed).toBe(false);
  expect(failed.problems).toEqual([
    '이 작업에서 바뀐 src/components/button.tsx에 닿는 지도(docs/features/index.md, docs/features/settings.md) 가운데 "바꾼 작업"에 이 작업이 있는 지도가 없다. 이 변경을 보여 주는 지도 하나 이상의 "바꾼 작업"에 "- edit-todo" 줄을 더한다.',
  ]);
  expect(passed.passed).toBe(true);
});

test("feature-map 검사는 닿는 지도가 없는 바뀐 파일을 _outside.md에 이유와 함께 적어야 통과시킨다", () => {
  writeProduct();
  write("docs/features/index.md", featureMap({ works: ["edit-todo"] }));

  const unmapped = check(["scripts/seed.ts"]);
  write("docs/features/_outside.md", "# 지도 밖\n\n- `scripts/seed.ts`\n");
  const noReason = check(["scripts/seed.ts"]);
  write(
    "docs/features/_outside.md",
    "# 지도 밖\n\n- `scripts/seed.ts`: 개발용 데이터를 넣는 스크립트다\n",
  );
  const listed = check(["scripts/seed.ts"]);

  expect(unmapped.passed).toBe(false);
  expect(unmapped.problems).toEqual([
    '이 작업에서 바뀐 파일에 닿는 지도가 없다: scripts/seed.ts. 이 파일이 새 입구면 지도를 만들고 "관련 코드"에 적는다. 입구가 아니면 이 파일을 import하는 입구에 지도가 있는지 본다. 어느 입구에서도 닿지 않는 파일이면 docs/features/_outside.md에 "- `scripts/seed.ts`: <이유>" 줄을 쓴다.',
  ]);
  expect(noReason.passed).toBe(false);
  expect(noReason.problems[0]).toBe(
    'docs/features/_outside.md의 줄에 이유가 없다: "- `scripts/seed.ts`". "- `경로`: 이유" 형식으로 쓴다.',
  );
  expect(listed.passed).toBe(true);
});

test("feature-map 검사는 _outside.md에 적은 파일이 지도에서 닿으면 실패한다", () => {
  writeProduct();
  write("docs/features/index.md", featureMap({ works: ["edit-todo"] }));
  write(
    "docs/features/_outside.md",
    "- `src/components/badge.tsx`: 어디서도 쓰지 않는다\n",
  );

  const run = check(["src/components/badge.tsx"]);

  expect(run.passed).toBe(false);
  expect(run.problems).toEqual([
    "docs/features/_outside.md에 적은 파일이 지도(docs/features/index.md)에서 닿는다: src/components/badge.tsx. docs/features/_outside.md에서 이 줄을 지운다.",
  ]);
});

test("feature-map 검사는 이 작업에서 실행 확인으로 통과한 기준이 지도에 있어야 통과시킨다", () => {
  writeProduct();
  writeSpec(project, "edit-todo", spec("할 일 고치기", 2), null);
  write("docs/features/index.md", featureMap({ works: ["edit-todo"] }));

  const missing = check([], ["FR1"]);
  write(
    "docs/features/index.md",
    featureMap({
      works: ["edit-todo"],
      criteria: ["edit-todo FR1: 할 일의 제목을 고친다"],
    }),
  );
  const recorded = check([], ["FR1"]);

  expect(missing.passed).toBe(false);
  expect(missing.problems).toEqual([
    '이 작업에서 실행 확인으로 통과한 기준의 줄이 어느 지도의 "실행으로 확인한 기준"에도 없다: FR1. 이 기준이 확인한 동작을 보여 주는 지도에 "- edit-todo FR1: <한 줄 요약>" 줄을 더한다.',
  ]);
  expect(recorded.passed).toBe(true);
});

test("feature-map 검사는 바뀐 파일을 알 수 없으면 형식, 관련 코드, 기준만 보고 그 사실을 적는다", () => {
  writeProduct();
  write("docs/features/index.md", featureMap());

  const unknown = check(null, ["FR1"]);
  write("docs/features/index.md", featureMap({ drop: ["바꾼 작업"] }));
  const broken = check(null, ["FR1"]);

  expect(unknown.passed).toBe(true);
  expect(unknown.reason).toBe(
    "기능 지도 1개를 검사했고 문제를 찾지 못했다. 이 작업에서 바뀐 파일을 알 수 없다. git 저장소가 아니거나 작업을 시작한 커밋을 모른다. 지도의 형식, 관련 코드, 실행으로 확인한 기준만 검사했다.",
  );
  expect(broken.passed).toBe(false);
  expect(broken.problems).toHaveLength(1);
});

test("feature-map 검사는 제품 코드가 아닌 바뀐 파일과 지운 파일을 지도와 잇지 않는다", () => {
  writeProduct();
  for (const path of [
    "src/components/button.test.tsx",
    "tests/helpers.ts",
    "src/env.d.ts",
    "next.config.ts",
    ".storybook/main.ts",
    ".eslintrc.cjs",
    "docs/snippet.ts",
    "tools/agent-app/cli.mjs",
    "README.md",
  ]) {
    write(path, "export {};\n");
  }

  const run = check([
    "src/components/button.test.tsx",
    "tests/helpers.ts",
    "src/env.d.ts",
    "next.config.ts",
    ".storybook/main.ts",
    ".eslintrc.cjs",
    "docs/snippet.ts",
    "tools/agent-app/cli.mjs",
    "README.md",
    "src/components/removed.tsx",
  ]);

  expect(run.passed).toBe(true);
});

test("검증 에이전트가 참고와 문제에 앞 기준 줄을 써도 엔진은 이 작업의 기준 줄만 읽는다", () => {
  const message = `판정: 문제 있음
작업: edit-todo

기준
- FR1: 통과. 제목을 고치고 목록에서 바뀐 제목을 봤다

문제
- 앞 기준 add-todo FR2: 깨졌다. 할 일을 추가해도 목록에 나오지 않는다
  1. / 를 연다
  2. "추가"를 누른다

범위 밖 변경
- 없음

참고
- 앞 기준 add-todo FR1: 통과. 할 일을 추가하고 목록에서 봤다
- 지도 어긋남: docs/features/index.md의 bun run dev가 3001번 포트로 뜬다`;

  const parsed = parseVerdict(message, ["FR1"]);

  expect(parsed.verdict).toBe("issues");
  expect(parsed.criteria).toEqual([
    {
      id: "FR1",
      result: "pass",
      note: "제목을 고치고 목록에서 바뀐 제목을 봤다",
    },
  ]);
  expect(parsed.missing).toEqual([]);
  expect(parsed.duplicated).toEqual([]);
  expect(parsed.problems).toEqual([
    '앞 기준 add-todo FR2: 깨졌다. 할 일을 추가해도 목록에 나오지 않는다\n1. / 를 연다\n2. "추가"를 누른다',
  ]);
});

test("brief의 features는 시작 전부터 있던 지도의 앞 작업 기준을 최근 작업부터 8개까지 준다", () => {
  writeProduct();
  git("init", "-q");
  writeSpec(project, "old-a", spec("할 일 추가", 6), null);
  writeSpec(project, "old-b", spec("할 일 지우기", 4), null);
  b58(project, "start", "old-a", "--title", "할 일 추가");
  b58(project, "start", "old-b", "--title", "할 일 지우기");
  write(
    "docs/features/index.md",
    featureMap({
      criteria: [
        "old-a FR1: 1번",
        "old-a FR2: 2번",
        "old-a FR3: 3번",
        "old-a FR4: 4번",
        "old-a FR5: 5번",
        "old-a FR9: 없는 기준",
        "old-b FR1: 1번",
        "old-b FR2: 2번",
        "old-b FR3: 3번",
        "old-b FR4: 4번",
        "edit-todo FR1: 이 작업의 기준",
      ],
      works: ["old-a", "old-b"],
    }),
  );
  write(
    "docs/features/settings.md",
    featureMap({
      entries: ["src/app/settings/page.tsx"],
      criteria: ["old-b FR1: 1번", "old-a FR6: 6번"],
    }),
  );
  commitAll("처음");
  b58(project, "start", "edit-todo", "--title", "할 일 고치기");
  writeSpec(project, "edit-todo", spec("할 일 고치기", 1), null);
  write(
    "src/components/button.tsx",
    "export function Button() { return 1; }\n",
  );
  write(
    "docs/features/about.md",
    featureMap({
      entries: ["src/app/settings/page.tsx"],
      criteria: ["old-b FR2: 2번"],
    }),
  );

  const { code, json } = b58(project, "brief", "--work", "edit-todo");

  expect(code).toBe(0);
  const step = (work: string, n: number) => ({
    work,
    id: `FR${n}`,
    given: ["화면이 열려 있다"],
    when: [`사용자가 ${n}번 버튼을 누른다`],
    then: [`시스템은 "${n}번"을 표시한다`],
  });
  expect(json.features).toEqual({
    maps: [
      {
        path: "docs/features/index.md",
        changedFiles: ["src/components/button.tsx"],
        criteria: [
          step("old-b", 1),
          step("old-b", 2),
          step("old-b", 3),
          step("old-b", 4),
          step("old-a", 1),
          step("old-a", 2),
          step("old-a", 3),
          step("old-a", 4),
        ],
      },
      {
        path: "docs/features/settings.md",
        changedFiles: ["src/components/button.tsx"],
        criteria: [],
      },
    ],
    omitted: 2,
  });
});

const TIMER_VERDICT = `판정: 통과
작업: add-timer

기준
- FR1: 통과. 1번 버튼을 누르고 "1번"을 봤다
- FR2: 확인 못 함. 2번 버튼이 화면에 보이지 않았다
`;

function reachFeatures(): void {
  writeProduct();
  writeConventions(project);
  git("init", "-q");
  commitAll("처음");
  requestApproval(project, "add-timer", "타이머", spec("타이머", 2), null);
  approveCurrent(project, "add-timer", "prompt-timer");
  expect(b58(project, "report").json.nextStage).toBe("10-develop");
  write(
    "src/components/button.tsx",
    "export function Button() { return 2; }\n",
  );
  write("scripts/seed.ts", "console.log('seed 2');\n");
  expect(b58(project, "report").json.nextStage).toBe("11-verify");
  verifierStops(project, TIMER_VERDICT);
  expect(b58(project, "report").json.nextStage).toBe("12-features");
}

test("기능 지도 단계의 next는 바뀐 파일마다 닿는 지도, 닿는 지도가 없는 파일, 통과한 기준을 준다", () => {
  reachFeatures();

  const before = b58(project, "next").json;
  const failed = b58(project, "report");
  write(
    "docs/features/index.md",
    featureMap({
      works: ["add-timer"],
      criteria: ["add-timer FR1: 1번 버튼을 누르면 1번이 보인다"],
    }),
  );
  write(
    "docs/features/_outside.md",
    "- `scripts/seed.ts`: 개발용 데이터를 넣는 스크립트다\n",
  );
  const after = b58(project, "next").json;
  const passed = b58(project, "report");

  expect(before.stage).toEqual({ id: "12-features", title: "기능 지도" });
  expect(before.features).toEqual({
    files: [],
    unmapped: ["scripts/seed.ts", "src/components/button.tsx"],
    verifiedCriteria: ["FR1"],
    reason: null,
  });
  expect(failed.code).toBe(1);
  expect(checkOf(failed.json, "feature-map").output?.problemCount).toBe(3);
  expect(after.features).toEqual({
    files: [
      {
        path: "src/components/button.tsx",
        maps: ["docs/features/index.md"],
      },
    ],
    unmapped: ["scripts/seed.ts"],
    verifiedCriteria: ["FR1"],
    reason: null,
  });
  expect(passed.code).toBe(0);
  expect(passed.json.nextStage).toBeNull();
  expect(passed.json.summary).toMatchObject({
    verified: [{ id: "FR1", note: '1번 버튼을 누르고 "1번"을 봤다' }],
    unverified: [{ id: "FR2", note: "2번 버튼이 화면에 보이지 않았다" }],
    featureMaps: ["docs/features/index.md"],
    outsideAdded: ["scripts/seed.ts"],
  });
  expect(
    passed.json.summary.skippedChecks.map((item: { id: string }) => item.id),
  ).toEqual(["lint", "typecheck", "test"]);
});

test("기능 지도 단계가 없던 엔진으로 시작한 작업은 검증 단계에서 끝난다", () => {
  b58(project, "start", "add-timer", "--title", "타이머");
  const file = join(project, ".b58", "work", "add-timer", "events.jsonl");
  const [first = "", ...rest] = readFileSync(file, "utf8").split("\n");
  const started = JSON.parse(first);
  started.stages = ["05-requirements", "10-develop", "11-verify"];
  writeFileSync(file, [JSON.stringify(started), ...rest].join("\n"));
  writeSpec(
    project,
    "add-timer",
    spec("타이머", 1).replace("판정 방법: 실행 확인", "판정 방법: 사용자 확인"),
    null,
  );
  b58(project, "report");
  approveCurrent(project, "add-timer", "prompt-old");
  b58(project, "report");
  b58(project, "report");

  const verified = b58(project, "report");

  expect(verified.code).toBe(0);
  expect(verified.json.stage.id).toBe("11-verify");
  expect(verified.json.nextStage).toBeNull();
  expect(
    verified.json.summary.skippedChecks.map((c: { id: string }) => c.id),
  ).toEqual(["lint", "typecheck", "test", "verification"]);
  expect(b58(project, "next", "--work", "add-timer").json.done).toBe(true);
});
