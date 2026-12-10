# 세션 인계: 로렌 탄(poteto)의 AI 개발 워크플로

이 문서는 2026년 12월 10일 claude.ai 대화에서 정리한 내용을 Claude Code 세션에 넘기기 위한 인계 문서다. 사실과 출처, 결정된 것, 남은 일을 담는다. 이 저장소의 실제 규칙은 AGENTS.md와 lint 설정이 정한다. 이 문서와 규칙이 다르면 규칙을 따른다.

## 이 문서를 쓰는 법 (Claude Code에게)

- 필요할 때 `@docs/agent-workflow/SESSION-HANDOFF.md`로 불러 읽는다. 매 세션 자동으로 읽힐 필요는 없다.
- 아래 수치는 출처마다 다르다. 수치를 인용할 때는 출처와 시점을 함께 적는다.
- 시각화 가이드 페이지는 claude.ai 아티팩트로 있다: https://claude.ai/artifact/FvGqM6XbQWYDBNVm4DnCi1 . 이 페이지는 소유자만 열 수 있어서 Claude Code가 직접 읽지 못한다. 필요한 내용은 이 문서에 옮겨 두었다.

## 1. 로렌 탄은 누구인가

- 닉네임 poteto. 지금은 SpaceX의 AI 조직(SpaceXSI)에서 Grok Bot 코어 팀으로 일한다. Grok Bot은 AI 팀원을 만드는 제품이다.
- Netflix를 거쳐 Meta에서 React Compiler 코어 팀으로 일했다. Cursor에서 첫 검증 스킬을 만들었고, 자신의 스킬 묶음 pstack을 Cursor 플러그인으로 공개했다(MIT).
- 코드베이스를 가꾸는 "정원사(gardener)" 역할을 맡았다.

## 2. 핵심 주장

에이전트를 더 많이 돌리기 전에, 에이전트를 믿을 수 있는 환경부터 만든다. 신뢰는 리뷰를 더 열심히 해서 생기지 않는다. 사람의 판단을 코드베이스, lint 규칙, 검증 도구에 심어 두어야 생긴다.

### 수치 (출처와 시점이 다르다)

| 수치 | 대상 | 출처 |
| --- | --- | --- |
| 한 달 약 2,000 PR | 본인 | pstack 가이드 1부 (2026년 8월 말) |
| 2026년 8월 2,462 PR | 본인 | pstack 가이드 2부 |
| 직전 한 달 약 3,000 PR | 본인 | AI Engineer CODE 발표 (2026년 11월) |
| 한 달 약 4,000 PR | 본인 | 동료 Roman Ugarte의 추정 (YC Lightcone) |
| 한 달 약 11,000 PR | Grok Bot 팀 | AI Engineer CODE 발표 |
| 되돌림(revert) 약 0.5% | Grok Bot 팀 | 같은 발표. 나중 PR로 고친 버그는 포함되지 않는다 |
| 하루 검토 PR 약 3개에서 약 300개로 | 본인 | 같은 발표. 2024년과 비교 |

### Poteto 피라미드 (실수를 어디서 막을지)

넓은 층일수록 투자할 곳이다. 위층은 한 번 고치면 계속 효과가 있고, 아래층은 매번 비용이 든다.

1. 코드베이스: API 설계, 아키텍처, 리팩터링으로 실수를 표현할 수 없게 만든다.
2. 정적 분석: lint, 타입, 컴파일러, 테스트, CI.
3. 검증: 런타임 검증과 형식 검증(TLA+, Lean, Bombadil).
4. 글로 쓴 지침: 규칙, 스킬, AGENTS.md. 판단이 꼭 필요할 때만 쓴다.
5. 사람 리뷰: 마지막 방어선. 위층이 놓친 것을 찾는 데 쓴다.

에이전트를 교정할 때마다 규칙 파일에 한 줄을 더하지 말고, 먼저 코드베이스를 고쳐서 결정적 검사로 만든다.

### 실제 사례 (Grok Bot)

- 클라이언트 프레임워크 Dune은 제품 코드에서 React의 useEffect를 금지한다. useEffect는 Dune이 제공하는 훅 안에서만 쓴다. 제품 코드는 그 훅을 호출한다. effect를 몇 개 훅에 모아 두면 그 훅만 관리하면 된다. Dune의 실제 훅 이름은 공개된 자료에 없다.
- Electron의 main 프로세스와 renderer 프로세스 디렉터리는 서로 import할 수 없다. 의존성 그래프 분석기와 lint가 막는다.
- 코드 주석의 약 99%를 금지한다. 에이전트가 우회책을 설명하는 주석을 근거로 우회책을 퍼뜨렸기 때문이다. 설명은 lint 진단 메시지로 옮긴다.
- 리뷰는 코드 diff 대신 영상, 스크린숏, 다이어그램 같은 증거를 본다.
- 릴리스마다 에이전트가 사용자처럼 앱을 쓰며 버그를 찾고, 수정 PR을 열고, 자동 병합한다.

### 검증 (pstack 가이드 1부)

- 검증이란 에이전트가 자기 일을 스스로 확인하는 능력이다. "완료"는 실제 앱에서 얻은 증거가 있어야 완료다.
- 검증 스킬은 두 가지로 만든다. 앱을 조작하는 표준 CLI, 그리고 기능 지도(Feature Map)다.
- 기능 지도는 기능마다 하는 일, 가는 길, CLI 조작법, 알려진 함정을 적은 마크다운이다. 로렌 탄은 이것을 "실체화된 기억(materialized memory)"이라고 부른다. 하루 한 번 이상 갱신한다.

### 맥락과 계획 (pstack 가이드 2부)

- 순서: 이해, 명세, 프로토타입, 아키텍처, 계획.
- 간접 프롬프트: 버그 리포트를 받으면 에이전트에게 먼저 문제를 자기 말로 다시 설명하게 한다.
- README 주도 개발: 공유 코드는 README나 튜토리얼을 먼저 쓰고 구현을 맞춘다.
- 플랜 모드 대신 프로토타입으로 계획한다. 버릴 변형 2~3개를 만들어 측정값과 스크린숏으로 비교한다.
- 관련 없는 호출 지점마다 같은 우회책이 나타나면 아키텍처가 틀렸다는 신호다.

### 병렬화와 자동화

- 순서: 에이전트 하나가 제품을 조작할 수 있게 한다. 맥락을 준다. 증거를 요구한다. 그다음에 여러 개로 늘린다.
- 로컬 git worktree는 머신 하나에 에이전트 10개 정도가 한계다. 검증이 튼튼해지면 클라우드 에이전트를 쓴다.
- 자동화는 유지보수, 성능, 버그 수정에 먼저 건다. 새 기능을 정하는 일은 사람이 한다.
- 자동 병합은 맨 마지막에 켠다. lint 규칙 추가, 나쁜 옛 예제 정리, 검증 수단 제공이 먼저다.

## 3. 만든 것: agent-guardrails-starter

React와 Node 프로젝트용 스타터 킷이다. 원본은 이 저장소의 `core/guardrails/`에 있다. 2026년 12월 11일에 `docs/agent-workflow/agent-guardrails-starter/`에서 옮겼고, 그 뒤로 이 저장소가 원본을 관리한다. 이 저장소는 워크플로우 엔진 B58을 관리하고 배포하는 프로젝트다. 엔진이 제품 저장소에 킷의 사본을 설치하게 할 계획이고, 설치 명령은 아직 없다. Node 22, ESLint 9.39, typescript-eslint 8.75, Playwright 1.65, React 19에서 실행해 확인했다. 규칙 테스트 81개와 기본 훅 테스트 6개가 통과하고, 킷 자체 코드도 자기 규칙을 통과한다. 2026년 12월 11일에 0.2.0으로 갱신했다.

| 구성 요소 | 하는 일 |
| --- | --- |
| `eslint.config.mjs`, `eslint/plugin-agent` | effect 훅 제한(실제 참조 추적, 라이브러리 래퍼와 클래스 생명주기 포함, 훅 폴더 안의 범용 래퍼 금지), 웹·API·공용 패키지 경계, config 밖의 환경 변수 읽기, any와 `as unknown as`, 타이머 우회책, 설명 주석, 가드레일을 끄는 주석을 막는다. 메시지마다 문제, 이유, 다음 행동을 적었다 |
| `templates/lib-hooks` | effect가 허용된 유일한 폴더에 넣을 기본 훅 6개(useOnlineStatus, useMediaQuery, useEventListener, useInterval, useDocumentTitle, useElementSize)와 상황별 대체 경로 표 |
| `tools/lint.mjs` | ESLint를 두 번 돌린다. 두 번째는 인라인 주석을 무시하고 가드레일 규칙만 검사한다. `.lint-baseline.json`이 있으면 래칫 모드로 동작한다 |
| `tools/agent-app/cli.mjs` | CDP로 Chromium을 띄우고 조작하는 검증 CLI. launch, open, snapshot, screenshot, click, fill, press, eval, watch, wait-settle, metrics, trace, api, features, stop, cleanup, doctor. 출력은 JSON이고 실패하면 `next` 필드에 다음 행동이 있다 |
| `docs/features` | 기능 지도 템플릿, 예시 2개, 매일 갱신 프롬프트 |
| `tools/feature-map-check.mjs` | 필수 섹션 누락, 없는 CLI 명령, 옮겨진 코드 경로를 잡는다 |
| `AGENTS.md` | 도구로 강제할 수 없는 판단만 담은 에이전트 규칙 |

내 프로젝트에 넣을 때는 `eslint.config.mjs` 맨 위의 `layout`을 먼저 고치고, `templates/lib-hooks`를 `layout.hooksDir`로 복사한다. 기본값은 apps/web, apps/api, packages/shared 모노레포다. Vite React와 Express가 한 저장소에 있으면 web은 `src`, api는 `server`, shared는 `shared`로 바꾼다. Claude Code에서는 CLAUDE.md에 `@AGENTS.md` 한 줄을 넣는다.

## 4. 대화에서 정리한 설명

### 깊은 모듈과 조합하기 쉬운 API

- 깊은 모듈(John Ousterhout, A Philosophy of Software Design): 인터페이스는 작고 단순한데 뒤에서 하는 일은 많은 모듈이다. 예: Unix의 open, read, write, close.
- 스타터 킷의 `click`은 연결, 요소 찾기, 0개·여러 개 처리, 안정화 대기, 콘솔 오류 수집을 한 명령에 숨긴다.
- 조합하기 쉽다는 말은 같은 입력 형식과 같은 출력 형식으로 작은 명령을 이어 붙일 수 있다는 뜻이다. 예: 모든 명령이 같은 선택자와 같은 JSON 형식을 쓰고, `trace`와 `metrics`가 다른 명령을 감싼다.

### --dry-run

- 실행하지 않고, 실행했을 때 바뀔 것만 보여 주는 옵션이다. 특정 도구의 명령이 아니라 관례다. 도구마다 지원 여부가 다르다.
- 모르는 옵션을 무시하는 도구도 있어서, `--dry-run`을 붙여도 실제로 실행될 수 있다. 처음 쓰는 도구는 `--help`로 먼저 확인한다.
- 지원 예: `git clean -n`, `git push --dry-run`, `npm publish --dry-run`, `rsync -n`, `kubectl apply --dry-run=client`, `aws ec2 ... --dry-run`. 같은 역할: `terraform plan`, `cdk diff`.
- Claude Code: 세션 전체에 붙이는 `--dry-run`은 없다. `claude purge --dry-run`, `claude import <source> --dry-run`처럼 일부 하위 명령만 지원한다. Claude의 작업을 미리 보려면 플랜 모드(`claude --permission-mode plan`, 또는 `Shift+Tab`)를 쓴다. 이미 한 변경은 체크포인트로 되돌린다.
- 이 저장소의 규칙: 삭제, 덮어쓰기, 배포, 마이그레이션, 대량 변경은 먼저 dry-run(또는 plan, diff)으로 실행하고, 결과를 보여 주고, 승인받은 뒤 실행한다. 더 단단하게 하려면 hooks로 강제한다.

### 브라우저 렌더링을 에이전트가 검증하는 방법

싸고 결정적인 것부터 정리했다.

1. 접근성 트리 스냅숏: Playwright MCP와 Vercel agent-browser는 스크린숏 대신 ref가 붙은 접근성 트리를 쓴다. 토큰이 적고 결정적이다. 색, 간격, canvas는 담지 못한다. 코딩 에이전트에게는 MCP보다 CLI가 토큰을 아낀다. 구조 고정은 `toMatchAriaSnapshot()`.
2. 결정적 레이아웃 검사: 가로 넘침, `overflow: hidden`에 잘린 텍스트, 요소 겹침, 간격 이상을 코드로 검사한다. 여러 화면 너비에서 돌린다.
3. axe-core: `@axe-core/playwright`의 `AxeBuilder`로 색 대비, 이름 없는 버튼 같은 접근성 위반을 잡는다.
4. 시각 회귀: `toHaveScreenshot()`. 글꼴 로드 대기(`document.fonts.ready`), 변하는 영역 가리기(mask), `clock.setFixedTime()`, `reducedMotion: 'reduce'`, `colorScheme: 'dark'`로 흔들림을 없앤다.
5. 성능과 런타임: Chrome DevTools MCP(chrome-devtools-mcp). 성능 trace, 네트워크, 콘솔. 사람이 쓰던 브라우저 세션에도 연결할 수 있다.
6. 컴포넌트 단위: Storybook MCP. 에이전트가 상호작용 테스트와 접근성 테스트를 돌리고 스스로 고친다. 미리보기 단계이고 React만 지원한다.
7. 상태 공간 탐색: Bombadil. 속성("잔액은 음수가 되지 않는다")을 적으면 UI를 스스로 탐색하며 검사한다.
8. 비전 모델 단언: Midscene.js `aiAssert`. 자연어로 보이는 모습을 검사한다. 결과가 매번 같지 않으므로 다른 방법으로 못 잡는 것에만 쓴다.

React 프로젝트에 넣는 순서: 1, 2, 3을 먼저 넣고, 핵심 화면만 4를 만들고, 성능 작업에 5를 쓰고, 6~8은 필요할 때 쓴다.

## 5. useEffect 금지의 대비책 (2026년 12월 11일 반영)

금지만 하고 대체 경로가 없으면 에이전트는 우회로를 찾는다. 그래서 세 가지를 함께 넣었다.

1. 대체 경로: `templates/lib-hooks/README.md`의 상황별 표와 기본 훅 6개. 오류 메시지가 이 표의 위치를 알려 준다.
2. 우회로 차단: `agent/no-raw-effect`는 import 모양이 아니라 실제 참조를 따라간다. 별칭, 네임스페이스, 구조 분해, require, 전역 React, `useInsertionEffect`, `react-use`·`ahooks`·`usehooks-ts`의 effect 래퍼, 클래스 생명주기를 잡는다. `import * as React`만 쓰는 코드는 더 이상 막지 않는다. `agent/no-generic-effect-wrapper`는 훅 폴더 안의 `useMount` 같은 범용 래퍼와 effect 재노출을 막는다.
3. 예외 절차: 표에 없는 사례는 하는 일이 이름에 드러나는 훅을 훅 폴더에 테스트와 함께 추가하고, CODEOWNERS로 사람이 리뷰한다.

## 6. 남은 일 (제안만 했고 아직 하지 않음)

- 검증 CLI에 `layout` 명령(넘침, 겹침, 잘림 검사)과 `a11y` 명령(axe 검사) 추가.
- 가이드 페이지의 Dune useEffect 문장을 더 쉽게 고치기.

## 7. 출처

- All Code Is Slop (Except Mine) 발표 녹취: https://sozai.app/transcript/all-code-is-slop-lauren-tan-spacexsi/
- 같은 발표 정리: https://www.teamday.ai/ai/lauren-tan-spacexsi-grok-bot-11000-agent-prs-lint-rules
- The Complete Guide to pstack Pt. 1: https://youmind.com/ar/landing/x-viral-articles/pstack-guide-ai-verification-skills
- The Complete Guide to pstack Pt. 2: https://youmind.com/landing/x-viral-articles/pstack-guide-part-two
- Cursor Compile용 발표 요약: https://www.webreactiva.com/blog/confianza-agentes-2500-prs
- YC Lightcone 팟캐스트 정리: https://www.teamday.ai/ai/roman-ugarte-lauren-tan-grok-bot-ai-coworkers-trust-ladder
- pstack 해설: https://www.theneuron.ai/explainer-articles/pstack-explained-lauren-tans-system-for-trustworthy-ai-agents/
- Playwright MCP 스냅숏: https://playwright.dev/mcp/snapshots
- Playwright ARIA 스냅숏: https://playwright.dev/docs/aria-snapshots
- Playwright 접근성 테스트: https://playwright.dev/docs/accessibility-testing
- Playwright Clock: https://playwright.dev/docs/clock
- Chrome DevTools for agents: https://developer.chrome.com/docs/devtools/agents/get-started
- Storybook MCP: https://storybook.js.org/docs/ai/mcp/overview
- Bombadil: https://github.com/antithesishq/bombadil
- Midscene.js: https://midscenejs.com/introduction
- Vercel agent-browser: https://github.com/vercel-labs/agent-browser
- Claude Code CLI 레퍼런스: https://code.claude.com/docs/en/cli-reference.md
- Claude Code 플랜 모드: https://code.claude.com/docs/en/common-workflows.md
