# agent-guardrails-starter

React와 Node 프로젝트에서 코딩 에이전트를 믿고 맡길 수 있게 만드는 스타터 킷이다. 로렌 탄(poteto)이 발표와 pstack 가이드에서 설명한 방식을 바로 쓸 수 있는 코드로 옮겼다.

핵심은 하나다. 에이전트를 교정할 때마다 규칙 문서에 한 줄을 더하지 말고, 그 실수를 코드가 막게 한다. 그리고 에이전트가 앱을 직접 실행해서 자기 일을 증거로 확인하게 한다.

## 들어 있는 것

| 구성 요소 | 하는 일 | 로렌 탄의 원칙 |
|---|---|---|
| `eslint.config.mjs`, `eslint/plugin-agent` | 에이전트가 자주 하는 실수를 lint로 막는다. 오류 메시지마다 근본 원인과 다음 행동을 적었다 | 교정은 글이 아니라 결정적 검사로 남긴다 |
| `templates/lib-hooks` | effect가 허용된 유일한 폴더에 넣을 기본 훅 세트와 상황별 대체 경로 표 | 금지에는 포장된 길이 함께 있어야 한다 |
| `tools/lint.mjs` | 인라인 주석으로 가드레일을 끄지 못하게 다시 검사하고, 기존 코드베이스용 래칫을 제공한다 | 새 안티패턴을 먼저 막고, 옛 코드는 그다음 치운다 |
| `tools/agent-app` | 에이전트가 브라우저(CDP)로 앱을 띄우고 조작하고 증거를 남기는 CLI | 검증은 인프라다. 지렛대를 만든다 |
| `docs/features` | 기능 지도. 기능마다 하는 일, 가는 길, CLI 조작법, 완료 증거, 함정을 적는다 | 실체화된 기억(materialized memory) |
| `tools/feature-map-check.mjs` | 기능 지도가 코드와 어긋나면 실패한다 | 지도를 매일 갱신한다 |
| `AGENTS.md` | 도구로 강제할 수 없는 판단만 담은 에이전트 규칙 | 글은 피라미드의 가장 얇은 층이다 |
| `examples/demo-app` | 킷을 1분 안에 체험해 보는 작은 웹 앱과 API | |

## 1분 체험

```bash
npm install
npx playwright install chromium
npm run demo
```

다른 터미널에서 실행한다.

```bash
npm run app -- launch
npm run app -- open /
npm run app -- snapshot
npm run app -- fill 'role=textbox[name="이메일"]' kim@example.com
npm run app -- click 'role=button[name="가입"]'
npm run app -- click 'role=button[name="통계 보기"]'
npm run app -- screenshot --full
npm run app -- stop
```

"통계 보기"를 누르면 결과 JSON의 `console`과 `failedRequests`에 500 오류가 잡힌다. 에이전트가 버그를 재현할 때 보는 정보가 이것이다.

이미 설치된 Chrome을 쓰고 싶으면 `AGENT_APP_CHROME`에 실행 파일 경로를 넣는다. macOS라면 `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`이다.

## 내 프로젝트에 넣기

1. 이 폴더의 `eslint/`, `tools/`, `docs/features/`, `AGENTS.md`, `eslint.config.mjs`를 프로젝트 루트로 복사한다.
2. `templates/lib-hooks/`를 웹 앱의 훅 폴더(`layout.hooksDir`, 기본값 `apps/web/src/lib/hooks`)로 복사한다. 이 폴더가 비어 있으면 effect 금지가 막다른 길이 된다.
3. 개발 의존성을 설치한다: `npm i -D eslint typescript-eslint typescript playwright`. 킷의 package.json에 있는 react, jsdom 등은 킷 안에서 훅 템플릿을 테스트하려고 넣은 것이라 옮기지 않아도 된다.
4. `package.json`의 `scripts`를 프로젝트의 `package.json`에 옮긴다. `demo`는 빼도 된다.
5. `.gitignore`에 `.agent-app/`을 추가한다.
6. `eslint.config.mjs` 맨 위의 `layout`을 프로젝트 구조에 맞게 고친다.
7. CODEOWNERS로 훅 폴더의 변경을 사람이 리뷰하게 한다.
8. Claude Code를 쓴다면 `CLAUDE.md`에 `@AGENTS.md` 한 줄을 넣어 이 규칙을 함께 읽게 한다.

### layout 고치기

기본값은 `apps/web`, `apps/api`, `packages/shared`로 나뉜 모노레포다. Vite React 앱과 Express 서버가 한 저장소에 있다면 이렇게 바꾼다.

```js
const layout = {
  web: "src",
  api: "server",
  shared: "shared",
  hooksDir: "src/lib/hooks",
  effectAllowed: ["src/lib/hooks/**", "src/lib/scheduling/**"],
  envAllowed: ["src/config/**", "server/config/**"],
  aliases: { "@": "src" },
};
```

이미 `eslint.config.js`가 있다면, 이 파일의 이름을 `eslint.guardrails.mjs`로 바꾸고 기존 설정에서 가져와 배열에 펼친다.

```js
import guardrails from "./eslint.guardrails.mjs";

export default [...existingConfig, ...guardrails];
```

### 기존 코드베이스에 켜기

규칙을 처음 켜면 기존 코드에서 위반이 많이 나온다. 그때는 래칫을 쓴다.

```bash
npm run lint:baseline
git add .lint-baseline.json
```

이제 `npm run lint`는 파일과 규칙별 위반 수가 기준선보다 늘어날 때만 실패한다. 새 위반은 막고, 옛 위반은 고칠 때마다 줄어든다. 위반이 줄면 `npm run lint:baseline`을 다시 실행해 기준선을 낮춘다. 기준선보다 늘어난 항목은 `--force` 없이는 저장되지 않는다.

## lint 규칙

| 규칙 | 막는 실수 | 적용 범위 |
|---|---|---|
| `agent/no-raw-effect` | 제품 코드에서 `useEffect`, `useLayoutEffect`, `useInsertionEffect` 사용. import 모양이 아니라 실제 참조를 따라가므로 별칭, 네임스페이스, 구조 분해, require, 전역 React를 모두 잡고 `import * as React`는 막지 않는다. `react-use`, `ahooks`, `usehooks-ts`의 effect 래퍼와 클래스 컴포넌트의 생명주기 메서드도 잡는다 | 웹. 훅 폴더는 허용 |
| `agent/no-generic-effect-wrapper` | 훅 폴더 안에서 `useMount`, `useEffectOnce` 같은 범용 래퍼를 만들거나 effect 훅을 그대로 다시 내보내기 | 훅 폴더 |
| `agent/no-cross-boundary-import` | 웹과 API, 공용 패키지 사이의 경계를 넘는 import (상대 경로, 별칭, 동적 import, require 모두) | 전체 |
| `no-restricted-properties`, `no-restricted-syntax` | config 모듈 밖에서 `process.env`, `import.meta.env` 읽기 | 전체. `config/`는 허용 |
| `no-restricted-syntax` | `any`, `as unknown as` 이중 캐스팅 | 전체 |
| `agent/no-timer-workaround` | `setTimeout(…, 0)`, `setImmediate`, `requestAnimationFrame`, `queueMicrotask`로 순서 미루기, Promise와 setTimeout으로 고정 대기 | 전체. `lib/hooks`, `lib/scheduling`은 허용 |
| `agent/no-comments` | 설명 주석, `@ts-ignore`, 이유 없는 `@ts-expect-error` | 전체. 처음에는 경고(warn) |
| `agent/no-guardrail-disable` | 가드레일 규칙을 주석으로 끄기, 규칙 이름 없는 `eslint-disable`, 이유 없는 disable | 전체 |

### effect 금지에는 대체 경로가 함께 있다

effect를 막기만 하면 에이전트는 `setTimeout`, 클래스 컴포넌트, 라이브러리 훅 같은 우회로를 찾는다. 그래서 이 킷은 세 가지를 함께 준다.

1. **대체 경로**: `templates/lib-hooks/README.md`의 상황별 표와 기본 훅 여섯 개(`useOnlineStatus`, `useMediaQuery`, `useEventListener`, `useInterval`, `useDocumentTitle`, `useElementSize`). 오류 메시지가 이 표의 위치를 알려 준다.
2. **우회로 차단**: `agent/no-raw-effect`가 라이브러리 래퍼와 클래스 생명주기까지 잡고, `agent/no-generic-effect-wrapper`가 훅 폴더 안의 범용 래퍼를 막는다. 두 규칙 모두 가드레일이라 주석으로 끌 수 없다.
3. **예외 절차**: 표에 없는 정당한 사례가 나오면, 하는 일이 이름에 드러나는 훅을 훅 폴더에 추가하는 변경을 테스트와 함께 따로 올리고 사람이 리뷰한다.

기존 코드에 effect가 많으면 래칫 기준선으로 새 사용만 막는다. 팀이 아직 준비되지 않았다면 `agent/no-raw-effect`만 경고(warn)로 시작해도 된다. 라이브러리 래퍼 목록은 `wrappers` 옵션으로 고친다.

### 주석 규칙

`agent/no-comments`는 경고로 시작한다. 래칫으로 새 주석을 막으면서 기존 주석을 줄이고, 충분히 줄면 오류(error)로 올린다. 팀이 쓰는 TODO 형식이나 JSDoc을 허용하려면 옵션을 쓴다.

```js
"agent/no-comments": ["warn", { allow: ["^\\s*TODO\\(@\\w+\\):"], allowJSDoc: true }],
```

## 검증 CLI 명령

모든 명령은 JSON을 출력한다. 실패하면 `next` 필드에 다음에 할 일이 적혀 있다. 브라우저는 CDP 포트를 열고 떠 있으므로, 명령마다 같은 탭에 다시 연결한다.

| 명령 | 하는 일 |
|---|---|
| `doctor` | 브라우저 실행 파일, 실행 중인 브라우저, 앱과 API 서버 응답을 점검한다 |
| `launch`, `stop` | 브라우저를 띄우고 끈다. `--headed`로 창을 볼 수 있다 |
| `open <경로>` | 앱 경로나 URL로 이동한다 |
| `snapshot` | 접근성 트리를 텍스트로 돌려준다. `--selector`로 범위를 좁힌다 |
| `click`, `fill`, `press` | 화면을 조작한다. 대상이 없거나 여러 개면 후보와 함께 실패한다 |
| `screenshot` | `.agent-app/shots`에 스크린숏을 저장한다 |
| `eval <식>` | 페이지에서 JavaScript 식을 실행한다 |
| `watch --for N` | N초 동안 콘솔 오류, 페이지 오류, 실패한 요청을 모은다 |
| `metrics [명령]` | CDP Performance 지표를 읽는다. 명령을 붙이면 그동안의 레이아웃과 스크립트 시간을 잰다 |
| `trace <명령>` | 명령 하나를 성능 trace로 기록하고 50ms를 넘는 긴 작업을 요약한다 |
| `api <METHOD> <경로>` | API 서버에 요청을 보낸다. `--data`, `--header`를 쓸 수 있다 |
| `features [검색어]` | 기능 지도에서 기능을 찾는다 |
| `cleanup` | 브라우저를 끄고 `.agent-app`을 지운다. `--dry-run`으로 먼저 확인한다 |

설정은 `agent-app.config.json`이나 환경 변수로 바꾼다: `APP_URL`, `API_URL`, `AGENT_APP_PORT`, `AGENT_APP_CHROME`.

## 교정을 규칙으로 바꾸는 순서

에이전트가 같은 실수를 두 번 하면 이 순서로 처리한다.

1. 코드 구조나 타입으로 그 실수를 표현할 수 없게 만들 수 있는지 본다.
2. 안 되면 `eslint/plugin-agent/rules`에 규칙을 추가한다. 내장 규칙(`no-restricted-syntax` 등)으로 충분하면 `eslint.config.mjs`에 선택자와 메시지만 더한다.
3. 오류 메시지에 세 가지를 적는다: 무엇이 문제인가, 왜 문제인가, 다음에 무엇을 하는가.
4. `eslint/plugin-agent/tests`에 통과해야 할 코드와 실패해야 할 코드를 테스트로 넣는다.
5. 기존 코드에 위반이 있으면 래칫 기준선을 갱신하고, 정리는 따로 진행한다.

이 일 자체를 에이전트에게 맡겨도 된다. 예: "방금 지적한 실수를 막는 lint 규칙을 eslint/plugin-agent에 테스트와 함께 추가해 줘. 메시지에는 원인과 다음 행동을 적어 줘."

## CI

`examples/ci/guardrails.yml`을 `.github/workflows/`로 복사하면 PR마다 규칙 테스트, lint, 기능 지도 검사가 돈다. 훅 폴더의 테스트는 프로젝트의 테스트 도구(예: Vitest)로 옮겨 함께 돌린다.

## 확인한 환경

- Node 22, ESLint 9.39, typescript-eslint 8.75, Playwright 1.65, Chromium 158에서 실행해 확인했다.
- 규칙 테스트 81개가 통과한다: `npm run test:rules`
- 기본 훅 테스트 6개가 React 19와 jsdom에서 통과한다: `npm run test:hooks`
- 기본 훅과 테스트가 strict 모드 타입 검사를 통과한다: `npm run typecheck:templates`
- 한 번에 모두 돌리려면 `npm run verify`를 쓴다
- 이 킷의 코드 자체도 이 규칙들을 통과한다: `npm run lint`
