# AGENTS.md

이 저장소에서 일하는 코딩 에이전트를 위한 규칙이다. 반복되는 실수는 이 파일이 아니라 lint 규칙과 검증 도구가 막는다. 이 파일에는 도구로 강제할 수 없는 판단만 적는다. 이 파일에 한 줄을 더하고 싶어지면, 먼저 lint 규칙이나 타입으로 만들 수 있는지 본다.

## 일을 시작할 때

1. 요청을 네 말로 다시 설명한다. 그리고 무엇을 완료의 증거로 보일지 먼저 적는다.
2. 관련 기능을 기능 지도에서 찾는다: `npm run app -- features <검색어>`
3. 버그라면 고치기 전에 재현한다. 재현하지 못하면 고치지 말고, 시도한 명령과 결과를 보고한다.
4. 지금 코드가 왜 이렇게 되어 있는지 모르겠다면 `git log -p`와 `git blame`으로 이유를 먼저 찾는다.

## 앱을 확인할 때

- 브라우저는 `npm run app -- launch`로 한 번 띄운다.
- 화면을 바꾼 뒤에는 `open`, `snapshot`, `click`이나 `fill`, `screenshot` 순서로 직접 확인한다.
- 클릭할 대상은 `snapshot`에서 찾은 역할과 이름으로 고른다. 예: `role=button[name="저장"]`
- 명령 결과의 `console`, `pageErrors`, `failedRequests`가 비어 있는지 본다.
- 성능을 바꿨다면 `metrics`나 `trace`로 바꾸기 전과 후를 함께 잰다.
- API를 바꿨다면 `npm run app -- api <METHOD> <경로>`로 응답을 확인한다.

## 완료를 보고할 때

- 증거를 붙인다: 스크린숏 경로, snapshot에서 바뀐 부분, API 응답, 테스트 출력.
- "될 것이다", "아마 동작한다" 같은 말로 완료를 보고하지 않는다.
- `npm run verify`가 통과해야 한다.

## lint를 만났을 때

- 메시지의 "다음 행동"대로 근본 원인을 고친다.
- 규칙을 끄는 주석을 쓰지 않는다. 가드레일 검사가 인라인 주석을 무시하고 다시 잡는다.
- 규칙이 틀렸다고 판단되면 우회하지 말고, 이유를 적어 사람에게 보고한다.

## 교정을 받았을 때

- 사람이 같은 지적을 두 번 하면, 그 실수를 막는 장치를 제안한다. 우선순위는 코드 구조나 타입, lint 규칙, 테스트, 이 파일 순서다.
- lint 규칙을 추가할 때는 `eslint/plugin-agent/rules`에 규칙을, `eslint/plugin-agent/tests`에 테스트를 함께 추가한다. 오류 메시지에는 무엇이 문제인지, 왜 문제인지, 다음에 무엇을 할지를 적는다.

## 기능을 바꿨을 때

- `docs/features`의 해당 파일을 함께 고친다. 새 기능이면 `_template.md`로 항목을 만든다.
- `npm run features:check`가 통과해야 한다.

## 하지 않는 것

- 주석으로 설명하지 않는다. 설명은 이름, 타입, 테스트로 옮긴다.
- `setTimeout(…, 0)`, `requestAnimationFrame`, 고정 시간 대기로 타이밍 문제를 덮지 않는다.
- 제품 코드에서 `useEffect`, `useLayoutEffect`, `useInsertionEffect`를 직접 쓰지 않는다. 라이브러리의 effect 래퍼(`useMount` 등)와 클래스 컴포넌트의 생명주기 메서드로 돌아가지도 않는다. 먼저 `apps/web/src/lib/hooks/README.md`의 상황별 표를 본다. 맞는 방법이 없으면 하는 일이 이름에 드러나는 훅을 그 폴더에 추가하고 테스트를 함께 쓴다.
- 웹, API, 공용 패키지 사이의 경계를 넘는 import를 하지 않는다.
- `process.env`나 `import.meta.env`를 config 모듈 밖에서 읽지 않는다.
- `any`와 `as unknown as`로 타입 오류를 덮지 않는다.
