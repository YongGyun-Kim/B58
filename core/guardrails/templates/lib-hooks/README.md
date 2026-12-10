# lib/hooks: effect가 허용된 유일한 폴더

이 폴더는 Dune의 "프레임워크 API"에 해당한다. 제품 코드는 `useEffect`, `useLayoutEffect`, `useInsertionEffect`를 직접 쓸 수 없다. 대신 이 폴더의 훅을 호출한다. effect를 이 폴더에 모아 두면 이 폴더만 꼼꼼히 관리하면 된다. 버그가 생겨도 한 곳만 고치면 된다.

## 설치

1. 이 폴더를 `eslint.config.mjs`의 `layout.hooksDir` 위치로 복사한다. 기본값은 `apps/web/src/lib/hooks`다.
2. 제품 코드에서는 `index.ts`를 통해 가져온다. 예: `import { useOnlineStatus } from "@/lib/hooks";`
3. 저장소에 CODEOWNERS를 두어 이 폴더의 변경은 사람이 리뷰하게 한다.

```
/apps/web/src/lib/hooks/ @팀의-리뷰어
```

## 상황별로 무엇을 쓰나

effect를 쓰고 싶어지면 먼저 이 표에서 하려는 일을 찾는다. 위의 여섯 줄은 effect가 필요 없다.

| 하려는 일 | 쓸 것 |
| --- | --- |
| props나 state로 계산되는 값 | 렌더링 중에 바로 계산한다. 계산이 비싸면 `useMemo`를 쓴다 |
| prop이 바뀌면 state를 처음 값으로 되돌리기 | 컴포넌트에 `key`를 준다 |
| 사용자 행동(클릭, 제출)에 반응 | 이벤트 핸들러 안에서 처리한다 |
| 부모에게 변경 알리기 | 변경을 일으킨 이벤트 핸들러에서 부모의 콜백을 함께 부른다 |
| 서버 데이터 불러오기 | 데이터 패칭 훅을 쓴다. 예: TanStack Query의 `useQuery` |
| 문서 제목 바꾸기 (React 19) | 컴포넌트 안에서 `<title>`을 렌더링한다 |
| 온라인 여부 | `useOnlineStatus()` |
| 미디어 쿼리 (다크 모드, 화면 너비) | `useMediaQuery("(min-width: 768px)")` |
| window, document, 요소의 이벤트 리스너 | `useEventListener("keydown", handler)` |
| 반복 타이머 | `useInterval(callback, 1000)`. `null`을 넘기면 멈춘다 |
| 문서 제목 바꾸기 (React 18) | `useDocumentTitle("설정")` |
| 요소 크기 재기 | `const [ref, size] = useElementSize<HTMLDivElement>()` |
| DOM 포커스, 서드파티 위젯 연결 | ref 콜백을 쓴다. React 19부터 ref 콜백이 정리 함수를 돌려줄 수 있다 |

표에 없는 일이면 아래 규칙대로 이 폴더에 새 훅을 추가한다.

## 이 폴더에 훅을 추가하는 규칙

- 이름에 하는 일 하나가 드러나야 한다. 예: `useOnlineStatus`, `useTrackPageView`
- `useMount`, `useEffectOnce`, `useUpdateEffect` 같은 범용 래퍼는 만들지 않는다. 범용 래퍼가 하나 생기면 그 래퍼를 통해 effect가 다시 모든 곳에 퍼진다. `agent/no-generic-effect-wrapper` 규칙이 이런 이름과 effect 훅의 재노출을 막는다.
- 브라우저 상태를 읽기만 하면 `useSyncExternalStore`를 먼저 검토한다. effect보다 렌더링과 어긋날 일이 적다.
- 콜백을 받는 훅은 최신 콜백을 ref에 담는다. 그래야 콜백이 바뀔 때마다 다시 구독하지 않는다. `useEventListener`와 `useInterval`이 이 방식을 쓴다.
- 훅마다 테스트를 함께 추가한다. 이 킷에서는 `templates/tests/lib-hooks.test.ts`가 예시다.
- `index.ts`에 내보내기를 추가한다.
