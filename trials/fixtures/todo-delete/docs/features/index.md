# 할 일 목록

## 가는 길

`npm run dev`로 개발 서버를 띄우고 `http://localhost:5173/`를 연다. 화면은 하나다. 입력 칸에 글을 쓰고 "추가" 버튼이나 Enter 키를 누르면 할 일이 생긴다. 할 일 줄의 체크박스로 완료를 표시하고 "삭제" 버튼으로 지운다.

## CLI로 조작

```sh
npm run dev
npm run app -- launch
npm run app -- doctor
npm run app -- open /
npm run app -- eval 'localStorage.clear(), 1'
npm run app -- fill 'role=textbox[name="할 일"]' '우유 사기'
npm run app -- click 'role=button[name="추가"]'
npm run app -- click 'role=checkbox[name="우유 사기"]'
npm run app -- click 'role=button[name="우유 사기 삭제"]'
npm run app -- snapshot
npm run app -- eval 'localStorage.getItem("todos")'
npm run app -- stop
```

두 탭 확인은 `npm run app -- eval 'window.__b=window.open("/","tabB"), 1'`로 둘째 탭을 연다.

## 알려진 함정

- `window.open`으로 탭을 열면 다음 명령부터 검증 CLI가 새 탭에 붙는다. 원래 탭은 `window.opener`로 읽는다.
- `window.close()`를 `eval`로 실행하면 탭은 닫히지만 명령은 `Target page, context or browser has been closed` 오류를 낸다.

## 관련 코드

- `src/main.tsx`

## 실행으로 확인한 기준

- todo-delete FR2: "삭제" 버튼을 누르면 확인 창 없이 그 할 일만 지운다
- todo-delete FR4: 새로고침해도 삭제한 할 일은 보이지 않는다
- todo-delete FR5: 다른 탭의 목록에서도 삭제한 할 일이 빠진다

## 바꾼 작업

- todo-delete
