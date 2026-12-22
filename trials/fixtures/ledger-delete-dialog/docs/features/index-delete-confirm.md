# 지출 삭제 확인 대화상자

## 가는 길

`/`에서 지출마다 있는 "삭제"를 누르면 뜬다. "삭제"를 누르면 지출이 지워지고, "취소"나 Esc 키를 누르면 지워지지 않는다.

## CLI로 조작

개발 서버를 `npm run dev`로 띄운다(기본 `http://localhost:3000`).

```bash
npm run app -- launch
npm run app -- open /
npm run app -- fill 'role=textbox[name="내용"]' '점심'
npm run app -- fill 'role=textbox[name="금액(원)"]' '9000'
npm run app -- click 'role=button[name="저장"]'
npm run app -- click 'role=button[name="점심 삭제"]'
npm run app -- press Escape
npm run app -- click 'role=button[name="점심 삭제"]'
npm run app -- click 'role=dialog >> role=button[name="삭제"]'
npm run app -- eval 'localStorage.clear()'
npm run app -- stop
```

## 알려진 함정

- 3000번 포트를 다른 서버가 쓰고 있으면 `npm run dev -- -p 3001`로 띄우고 전체 주소를 연다.
- 대화상자의 "삭제"는 `role=dialog >> role=button[name="삭제"]`로 고른다.

## 관련 코드

- `src/app/ledger.tsx`

## 실행으로 확인한 기준

- expense-delete-confirm FR5: Esc 키를 누르면 지우지 않고 대화상자를 닫는다.
- expense-delete-confirm FR6: 대화상자가 뜨고 Enter 키를 누르면 지우지 않고 닫는다.
- expense-delete-confirm FR7: 삭제를 확정한 지출은 새로고침해도 보이지 않는다.

## 바꾼 작업

- expense-delete-confirm
