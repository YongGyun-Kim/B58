# 가계부 첫 화면

## 가는 길

브라우저에서 `/`를 연다. "날짜", "내용", "금액(원)"을 입력하고 "저장"을 누르면 지출이 추가된다. 지출마다 있는 "삭제"를 누르면 확인 대화상자가 뜨고, 대화상자의 "삭제"를 누르면 지워진다(`index-delete-confirm.md`). "내용 검색"에 글자를 입력하면 내용에 그 글자가 있는 지출만 목록에 남는다. "달별 합계" 링크를 누르면 `/monthly`로 간다.

## CLI로 조작

개발 서버를 `npm run dev`로 띄운다(기본 `http://localhost:3000`). 다른 포트를 쓰면 `agent-app.config.json`의 `appUrl`, `apiUrl`, `port`를 맞춘다.

```bash
npm run app -- launch
npm run app -- open /
npm run app -- fill 'role=textbox[name="날짜"]' 2026-12-01
npm run app -- fill 'role=textbox[name="내용"]' '점심'
npm run app -- fill 'role=textbox[name="금액(원)"]' '9000'
npm run app -- click 'role=button[name="저장"]'
npm run app -- snapshot
npm run app -- fill 'role=searchbox[name="내용 검색"]' '점심'
npm run app -- eval 'window.__mark=1, setTimeout(()=>location.reload(),50), "reloading"'
npm run app -- wait-settle
npm run app -- click 'role=button[name="점심 삭제"]'
npm run app -- click 'role=dialog >> role=button[name="삭제"]'
npm run app -- eval 'localStorage.clear()'
npm run app -- stop
```

## 알려진 함정

- 3000번 포트를 다른 프로젝트의 서버가 쓰고 있을 수 있다. 화면에 "가계부" 제목이 있는지 확인한다. 다른 프로젝트의 서버면 `npm run dev -- -p 3001`로 띄우고 `npm run app -- open http://localhost:3001/`처럼 전체 주소를 연다.
- 지출은 브라우저의 localStorage(`expenses` 키)에 남는다. 확인을 시작할 때 저장된 기록이 있으면 합계가 달라진다.
- "달별 합계"에 갔다가 "첫 화면" 링크로 돌아오면 날짜 입력란에 직전에 입력한 날짜가 남는다.

## 관련 코드

- `src/app/page.tsx`

## 실행으로 확인한 기준

- expense-monthly-total FR3: 새로고침해도 저장한 지출과 합계가 남는다.
- expense-search FR6: 새로고침 전에 저장한 지출을 내용 검색으로 찾는다.

## 바꾼 작업

- expense-monthly-total
- expense-monthly-summary
- amount-won-symbol
- expense-search
- expense-delete-confirm
