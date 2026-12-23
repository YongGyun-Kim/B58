# 할 일 목록

## 가는 길

`npm run dev`로 개발 서버를 띄우고 `http://localhost:5173/`를 연다. 화면은 하나다. 입력 칸에 글을 쓰고 "추가" 버튼이나 Enter 키를 누르면 할 일이 생긴다. 목록 위의 "남은 할 일 N개"가 미완료 할 일의 수다. 할 일 줄의 체크박스로 완료를 표시하고 "삭제" 버튼으로 지운다. "수정" 버튼을 누르면 입력 칸이 뜨고, "저장" 버튼이나 Enter 키로 글을 바꾸며 "취소" 버튼이나 Escape 키로 그만둔다. "완료 숨기기" 체크박스를 선택하면 완료 할 일이 목록에서 빠진다. 목록 아래의 "완료한 할 일 삭제" 버튼은 숨긴 것을 포함해 완료 할 일을 모두 지운다.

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
npm run app -- click 'role=checkbox[name="완료 숨기기"]'
npm run app -- click 'role=button[name="우유 사기 수정"]'
npm run app -- fill 'role=textbox[name="우유 사기 글"]' '두유 사기'
npm run app -- press Enter
npm run app -- click 'role=button[name="두유 사기 삭제"]'
npm run app -- click 'role=button[name="완료한 할 일 삭제"]'
npm run app -- snapshot
npm run app -- eval 'localStorage.getItem("todos")'
npm run app -- stop
```

두 탭 확인은 `npm run app -- eval 'window.__b=window.open("/","tabB"), 1'`로 둘째 탭을 연다.

## 알려진 함정

- `window.open`으로 탭을 연 뒤 검증 CLI가 붙는 탭은 실행마다 다를 수 있다. 새 탭에 붙으면 원래 탭은 `window.opener`로 읽고, 원래 탭에 남으면 새 탭은 `window.__b`로 읽는다.
- `window.close()`를 `eval`로 실행하면 탭은 닫히지만 명령은 `Target page, context or browser has been closed` 오류를 낸다.
- 새로고침해도 "완료 숨기기" 체크가 유지된다(`sessionStorage`의 `hideDone`). todo-hide-completed FR4와 어긋나며, todo-remaining-count 작업에서 고치지 않기로 했다.

## 관련 코드

- `src/main.tsx`

## 실행으로 확인한 기준

- todo-delete FR2: "삭제" 버튼을 누르면 확인 창 없이 그 할 일만 지운다
- todo-delete FR4: 새로고침해도 삭제한 할 일은 보이지 않는다
- todo-delete FR5: 다른 탭의 목록에서도 삭제한 할 일이 빠진다
- todo-hide-completed FR1: "완료 숨기기"를 선택하면 완료 할 일이 보이지 않는다
- todo-remaining-count FR1: 페이지를 열면 "남은 할 일 N개"가 보인다
- todo-edit FR2: 글을 고치고 Enter 키를 누르면 완료 표시와 순서를 유지한 채 글이 바뀐다
- todo-edit FR5: 페이지를 다시 불러와도 고친 글이 보인다
- todo-clear-completed FR1: "완료한 할 일 삭제"를 누르면 확인 창 없이 완료 할 일만 모두 지운다
- todo-clear-completed FR4: 일괄 삭제한 할 일은 페이지를 다시 불러와도 보이지 않는다

## 바꾼 작업

- todo-delete
- todo-hide-completed
- todo-remaining-count
- todo-edit
- todo-clear-completed
